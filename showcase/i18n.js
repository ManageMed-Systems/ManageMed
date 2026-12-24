// ============================================================================
// ManageMed One showcase — English / 中文 copy and language switcher
// ============================================================================

const STORAGE_KEY = 'managemed-lang';
const SUPPORTED = ['en', 'zh'];

const META = {
  en: {
    title: 'ManageMed One — A clearer path to every dose',
    description: 'ManageMed One connects medication tasks, cabinet access and nurse-led verification for care teams.',
  },
  zh: {
    title: 'ManageMed One — 让每一次用药都清晰可循',
    description: 'ManageMed One 为护理团队打通用药任务、药柜取用与护士核验的完整流程。',
  },
};

const TEXT = {
  en: {
    'nav.home': 'ManageMed home',
    'nav.label': 'Main navigation',
    'nav.prototype': 'Prototype',
    'nav.story': 'Our story',
    'nav.platform': 'Visit platform',
    'lang.label': 'Language',
    'hero.title': 'A clearer path<br> to every dose.',
    'hero.summary': 'One connected workflow for medication reminders, cabinet access and nurse-led verification.',
    'hero.cta': 'See how it works',
    'viewer.canvas': 'Interactive three-dimensional medication cabinet. Drag or use the arrow keys to rotate.',
    'viewer.rotateLeft': 'Rotate left',
    'viewer.reset': 'Reset view',
    'viewer.rotateRight': 'Rotate right',
    'viewer.loading': 'Loading 3D model…',
    'viewer.drag': 'Drag to rotate · 360°',
    'viewer.unavailable': '3D unavailable · Reload to retry',
    'viewer.restoring': 'Restoring 3D view…',
    'workflow.kicker': 'The workflow',
    'workflow.title': 'From reminder to round.',
    'workflow.s1.title': 'See what’s due',
    'workflow.s1.body': 'Find the resident, medication and time in one scheduled task.',
    'workflow.s2.title': 'Open the cabinet',
    'workflow.s2.body': 'Request access from the web workspace or cabinet screen.',
    'workflow.s3.title': 'Check, then record',
    'workflow.s3.body': 'Camera-assisted recognition is in development. The nurse reviews and records each outcome.',
    'story.kicker': 'Our story',
    'story.title': 'Built around the nurse.',
    'story.body': 'We started by asking how care teams could follow a medication task from reminder to handover. Our goal is a clear next step, a record of each action and decisions that stay with the care team.',
  },
  zh: {
    'nav.home': 'ManageMed 首页',
    'nav.label': '主导航',
    'nav.prototype': '产品原型',
    'nav.story': '我们的故事',
    'nav.platform': '访问平台',
    'lang.label': '语言',
    'hero.title': '让每一次用药<br>都清晰可循。',
    'hero.summary': '一套连贯的流程，涵盖用药提醒、药柜取用与护士核验。',
    'hero.cta': '了解工作流程',
    'viewer.canvas': '可交互的三维智能药柜。拖动或使用方向键旋转。',
    'viewer.rotateLeft': '向左旋转',
    'viewer.reset': '重置视角',
    'viewer.rotateRight': '向右旋转',
    'viewer.loading': '正在加载三维模型…',
    'viewer.drag': '拖动旋转 · 360°',
    'viewer.unavailable': '三维视图暂不可用 · 刷新重试',
    'viewer.restoring': '正在恢复三维视图…',
    'workflow.kicker': '工作流程',
    'workflow.title': '从提醒到给药，全程衔接。',
    'workflow.s1.title': '查看待办',
    'workflow.s1.body': '在一条计划任务中查看住户、药品与用药时间。',
    'workflow.s2.title': '打开药柜',
    'workflow.s2.body': '通过网页工作台或药柜屏幕申请开柜。',
    'workflow.s3.title': '核对并记录',
    'workflow.s3.body': '摄像头辅助识别正在开发中。每项结果均由护士确认并记录。',
    'story.kicker': '我们的故事',
    'story.title': '以护士为中心而设计。',
    'story.body': '我们从护理团队如何跟进一项用药任务——从提醒到交接——开始思考。我们希望每一步都有清晰的指引，每个操作都有据可查，每项决策都由护理团队掌握。',
  },
};

function initialLang() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (SUPPORTED.includes(saved)) return saved;
  } catch {
    // Storage can be unavailable in private browsing.
  }
  return (navigator.language || '').toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

let current = initialLang();

export function currentLang() {
  return current;
}

export function t(key) {
  return TEXT[current]?.[key] ?? TEXT.en[key] ?? '';
}

export function applyLanguage(lang) {
  if (!SUPPORTED.includes(lang)) lang = 'en';
  current = lang;
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  document.title = META[lang].title;
  document.querySelector('meta[name="description"]')?.setAttribute('content', META[lang].description);
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-html]')) el.innerHTML = t(el.dataset.i18nHtml);
  for (const el of document.querySelectorAll('[data-i18n-aria]')) el.setAttribute('aria-label', t(el.dataset.i18nAria));
  for (const btn of document.querySelectorAll('.lang-btn')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.lang === lang));
  }
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // Ignore unavailable storage.
  }
  window.dispatchEvent(new CustomEvent('languagechange', { detail: { lang } }));
}

for (const btn of document.querySelectorAll('.lang-btn')) {
  btn.addEventListener('click', () => applyLanguage(btn.dataset.lang));
}

applyLanguage(current);
