# ManageMed 实体空柜联调

这套程序对接压缩包中的 `PoC-LockTest` UART 柜板。保留 Nano 柜板程序，用本目录的 `ManageMed-USB-Bench.ino` 作为独立联调用 Hub 固件。它沿用 UART2 的 RX GPIO16、TX GPIO17、9600 波特率及柜板的 `Q:<id>`、`U:<id>` 和 `S:<id>:<state>` 协议。完整 Hub 的界面、RFID、Wi-Fi 和相机在另一份固件中，避免用此联调固件覆盖唯一的原型设备副本。

## 首次接入

1. 先确认手里的设备运行的是压缩包的 PoC-LockTest 柜板程序，且空柜断开给药流程。对照压缩包确认线路及电平转换。验证 Nano 的 `CAB_ID` 与 Hub 草图中的 `kCabinetId` 相同；先只接一个柜。
2. 在管理员批准的独立测试医院中登记实体设备，用其实际科室。联调医院的代码以 `MM-BENCH-` 开头，并使用单独的护士测试账号。
3. 由管理员生成仅供该设备使用的 Cabinet 凭证。在数据库中将合成任务、设备 UUID、护士 UUID 和真实柜板编号写入 `private.physical_bench_bindings`。待设备与科室匹配后，对这一条绑定启用 `enabled`。普通注册用户和公共演示账号均没有这一绑定。凭证保存在现场电脑的环境变量中。
4. 选择一种连接方式：

   **ESP32 直连 Wi‑Fi**：安装 ArduinoJson 7，在草图同目录将 `bench_config.example.h` 复制为 `bench_config.h`，在本机填写 Wi‑Fi、Supabase 项目 URL、发布密钥、设备 UUID、设备凭证和柜号。示例已附当前项目 HTTPS 证书链验证过的 GlobalSign 根证书。换项目时核对 `MM_ROOT_CA`。ESP32 需要能访问该 HTTPS 域名和 NTP 校时服务。烧录后由 ESP32 主动查询云端，不启动局域网 HTTP 服务，也不接受 USB 开柜指令。

   **USB 联调**：不添加 `bench_config.h` 时，草图使用 USB 串口。现场电脑安装 `pyserial`，在本机环境变量中设置 `MANAGEMED_SUPABASE_URL`、`MANAGEMED_PUBLISHABLE_KEY`、`MANAGEMED_DEVICE_ID`、`MANAGEMED_DEVICE_TOKEN`，再用实际串口和柜号启动：

   ```text
   python -m pip install pyserial
   python bridge.py --port COM5 --cabinet 1 --arm-empty-bench
   ```

5. 用指定测试护士登录网站，从该合成任务详情进入「实体药柜联调」并点击「打开药柜」。先确认只响应对应柜号，再分别检查未接线、锁已释放、丢失回执、关闭桥接程序及任务撤权。每条已领取的指令只有一次执行机会。

两种方式均通过主动 HTTPS 请求与 Supabase 通信。旧 PoC 的局域网开锁接口不参与该流程。柜板目前回传锁传感器，网页显示锁是否释放。柜门位置、相机、YOLO 和给药结果各有独立状态。

使用 ESP32-S3 原生 USB 调试时，可按实际开发板配置 USB CDC On Boot。这份草图保留 PoC-LockTest 的单柜 UART 路线，完整原型的两组串口、屏幕和相机需要在对应 Hub 固件中另行合并。

## ESP32-S3 + ChenBobo PoC

`chenbobo/adapt.py` accepts the original `PoC-Demo-ChenBobo.ino` and creates a separate sketch. It uses the original routing for cabinets 1–2 on UART2 and 3–4 on UART1, and displays cloud bench status on the existing Guition screen. The original sketch is left untouched. The adapted sketch runs the original local mode when no Wi‑Fi configuration is present. With `bench_config.h` present, it runs the cloud bench mode and pauses RFID-triggered demo release so the two paths cannot actuate a lock together.
