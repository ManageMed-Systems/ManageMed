#include <Arduino.h>

#if __has_include("bench_config.h")
#include "bench_config.h"
#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <time.h>
#define MM_USE_WIFI 1
#else
#define MM_USE_WIFI 0
#endif

// PoC-LockTest ring: UART2, RX GPIO16 through divider, TX GPIO17.
HardwareSerial ring(2);
#if MM_USE_WIFI
constexpr uint8_t kCabinetId = MM_CABINET_ID;
static_assert(kCabinetId >= 1 && kCabinetId <= 16, "Invalid cabinet ID");
#else
constexpr uint8_t kCabinetId = 1;  // Match the Nano's CAB_ID and the cloud task binding.
#endif
constexpr uint32_t kQueryTimeout = 1500;
constexpr uint32_t kUnlockTimeout = 2500;
constexpr uint32_t kMinimumGap = 5000;
char command[32];
size_t length = 0;
bool overflow = false;
bool attempted = false;
uint32_t previousAttempt = 0;

enum class LockState { Unknown, Closed, Open };
enum class Phase { Idle, Querying, Unlocking };
Phase phase = Phase::Idle;
LockState receipt = LockState::Unknown;
uint32_t deadline = 0;
String line;

#if MM_USE_WIFI
constexpr uint32_t kPollInterval = 2000;
constexpr uint32_t kWifiInterval = 15000;
uint32_t lastPoll = 0;
uint32_t lastWifiAttempt = 0;
String pendingCommand;
const char* pendingResult = nullptr;

bool callCloud(const char* response, String& body) {
  WiFiClientSecure connection;
  connection.setCACert(MM_ROOT_CA);
  HTTPClient request;
  if (!request.begin(connection, MM_SUPABASE_URL "/rest/v1/rpc/physical_bench_controller")) return false;
  request.setConnectTimeout(3000);
  request.setTimeout(4000);
  request.setFollowRedirects(HTTPC_DISABLE_FOLLOW_REDIRECTS);
  request.addHeader("Content-Type", "application/json");
  request.addHeader("apikey", MM_PUBLISHABLE_KEY);
  request.addHeader("x-managemed-device-token", MM_DEVICE_TOKEN);

  JsonDocument payload;
  payload["did"] = MM_DEVICE_ID;
  if (response) {
    payload["command_id"] = pendingCommand;
    payload["observed"] = response;
  }
  String json;
  serializeJson(payload, json);
  const int status = request.POST(json);
  if (status == 200) body = request.getString();
  request.end();
  return status == 200;
}
#endif

void finishOpen(const char* result) {
  phase = Phase::Idle;
#if MM_USE_WIFI
  pendingResult = result;
#else
  Serial.print("MM:RESULT:");
  Serial.println(result);
#endif
}


void sendRing(const char* verb) {
  while (ring.available()) ring.read();
  line = "";
  receipt = LockState::Unknown;
  ring.printf("%s:%u\n", verb, kCabinetId);
}

void sampleRing() {
  while (ring.available()) {
    const char c = ring.read();
    if (c == '\n') {
      const String prefix = "S:" + String(kCabinetId) + ":";
      if (line == prefix + "CLOSED") receipt = LockState::Closed;
      if (line == prefix + "OPEN") receipt = LockState::Open;
      line = "";
    } else if (c != '\r') {
      if (line.length() < 48) line += c;
      else line = "";
    }
  }
}

void startOpen(const char* input) {
  if (phase != Phase::Idle) return;
  char expected[32];
  snprintf(expected, sizeof(expected), "MM:OPEN:%u", kCabinetId);
  if (strcmp(input, expected) != 0 || (attempted && (millis() - previousAttempt) < kMinimumGap)) {
    finishOpen("not_attempted");
    return;
  }
  phase = Phase::Querying;
  deadline = millis() + kQueryTimeout;
  sendRing("Q");
}

#if MM_USE_WIFI
void pollCloud() {
  if (phase != Phase::Idle) return;
  if (WiFi.status() != WL_CONNECTED) {
    if (millis() - lastWifiAttempt >= kWifiInterval) {
      lastWifiAttempt = millis();
      WiFi.reconnect();
    }
    return;
  }
  if (time(nullptr) < 1700000000 || millis() - lastPoll < kPollInterval) return;
  lastPoll = millis();
  String response;
  if (pendingResult) {
    if (callCloud(pendingResult, response)) {
      pendingCommand = "";
      pendingResult = nullptr;
    }
    return;
  }
  const uint32_t started = millis();
  if (!callCloud(nullptr, response) || response == "null") return;
  JsonDocument commandDoc;
  if (deserializeJson(commandDoc, response)) return;
  const char* id = commandDoc["id"] | "";
  if (strlen(id) != 36) return;
  pendingCommand = id;
  const int remaining = commandDoc["remaining_ms"] | 0;
  const int cabinet = commandDoc["cabinet"] | 0;
  if (cabinet != kCabinetId || remaining - static_cast<int>(millis() - started) < 8000) {
    finishOpen("not_attempted");
    return;
  }
  char input[32];
  snprintf(input, sizeof(input), "MM:OPEN:%u", kCabinetId);
  startOpen(input);
}
#endif

void setup() {
  Serial.begin(115200);
  ring.begin(9600, SERIAL_8N1, 16, 17);
#if MM_USE_WIFI
  WiFi.mode(WIFI_STA);
  WiFi.begin(MM_WIFI_SSID, MM_WIFI_PASSWORD);
  configTime(0, 0, "pool.ntp.org", "time.google.com");
  Serial.println("ManageMed bench: outbound HTTPS mode");
#endif
}

void loop() {
#if MM_USE_WIFI
  pollCloud();
#else
  while (Serial.available()) {
    const char c = Serial.read();
    if (c == '\n') {
      command[length] = '\0';
      if (!overflow && phase == Phase::Idle) startOpen(command);
      length = 0;
      overflow = false;
    } else if (c != '\r') {
      if (length + 1 < sizeof(command)) command[length++] = c;
      else overflow = true;
    }
  }
#endif
  sampleRing();
  const bool timedOut = static_cast<int32_t>(millis() - deadline) >= 0;
  if (phase == Phase::Querying) {
    if (!timedOut && receipt == LockState::Closed) {
      attempted = true;
      previousAttempt = millis();
      sendRing("U");
      deadline = millis() + kUnlockTimeout;
      phase = Phase::Unlocking;
    } else if (receipt == LockState::Open || timedOut) {
      finishOpen("not_attempted");
    }
  } else if (phase == Phase::Unlocking && (receipt == LockState::Open || timedOut)) {
    finishOpen(receipt == LockState::Open ? "released" : "unconfirmed");
  }
}
