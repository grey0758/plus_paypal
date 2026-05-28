/**
 * signup-automation.js
 *
 * 基于 GuJumpgate signup-page.js 的页面状态检测 + 自动化逻辑，
 * 适配 Playwright（CDP）环境运行。
 *
 * 核心概念：
 * - inspectSignupEntryState(): 检测页面当前状态（entry_home / email_entry / phone_entry / password_page / verification_page / profile_page 等）
 * - ensureSignupEntryReady(): 等待注册入口就绪，自动点击触发按钮直到邮箱输入框出现
 * - fillSignupEmailAndContinue(): 填写邮箱并点击继续
 * - fillVerificationCode(): 填写验证码（支持单输入框和分格6位输入框）
 * - step5_fillNameBirthday(): 填写姓名+生日/年龄
 */

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ==================== 工具函数（来自 GuJumpgate content/utils.js） ====================

function isVisibleElement(el) {
    if (!el) return false;
    const style = window.getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return style.display !== 'none'
        && style.visibility !== 'hidden'
        && rect.width > 0
        && rect.height > 0;
}

function isActionEnabled(el) {
    return Boolean(el)
        && !el.disabled
        && el.getAttribute('aria-disabled') !== 'true';
}

function getActionText(el) {
    return [
        el?.textContent,
        el?.value,
        el?.getAttribute?.('aria-label'),
        el?.getAttribute?.('title'),
    ]
        .filter(Boolean)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * React 兼容的表单填写：使用原生 setter 触发 React 状态更新
 */
function fillInput(page, selector, value) {
    return page.evaluate((args) => {
        const { selector, value } = args;
        const el = document.querySelector(selector);
        if (!el) return false;
        const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        nativeSetter.call(el, value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
    }, { selector, value });
}

/**
 * React 兼容的点击：多层降级策略
 * 1. Playwright locator.click()（React 原生支持）
 * 2. Element.click()（浏览器原生）
 * 3. MouseEvent dispatch（兜底）
 */
async function simulateClick(page, selector) {
    try {
        const count = await page.locator(selector).count();
        if (count === 0) return false;

        await page.locator(selector).first().click({ timeout: 5000 });
        return true;
    } catch (_) {}

    try {
        return await page.evaluate(({ sel }) => {
            const el = document.querySelector(sel);
            if (!el) return false;
            el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true }));
            return true;
        }, { sel: selector });
    } catch (_) {}

    return false;
}

function humanPause(min = 250, max = 850) {
    const duration = Math.floor(Math.random() * (max - min + 1)) + min;
    return sleep(duration);
}

function randomDelay(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

// ==================== 页面状态检测（来自 GuJumpgate signup-page.js） ====================

// 邮箱输入框选择器（扩展版）
const SIGNUP_EMAIL_INPUT_SELECTORS = [
    'input[type="email"]',
    'input[autocomplete="email"]',
    'input[autocomplete="username"]',
    'input[name="email"]',
    'input[name="username"]',
    'input[id*="email"]',
    'input[placeholder*="email" i]',
    'input[placeholder*="电子邮件"]',
    'input[placeholder*="邮箱"]',
    'input[aria-label*="email" i]',
    'input[aria-label*="电子邮件"]',
    'input[aria-label*="邮箱"]',
].join(', ');

// 验证码输入框选择器
const VERIFICATION_CODE_INPUT_SELECTORS = [
    'input[name="code"]',
    'input[name="otp"]',
    'input[autocomplete="one-time-code"]',
    'input[type="text"][maxlength="6"]',
    'input[type="tel"][maxlength="6"]',
    'input[aria-label*="code" i]',
    'input[placeholder*="code" i]',
    'input[inputmode="numeric"]',
].join(', ');

// 密码输入框选择器
const SIGNUP_PASSWORD_INPUT_SELECTOR = 'input[name="password"]';

// 名字输入框选择器
const NAME_INPUT_SELECTORS = [
    'input[name="name"]',
    'input[autocomplete="name"]',
    'input[placeholder*="name" i]',
    'input[placeholder*="全名"]',
].join(', ');

// 年龄输入框选择器
const AGE_INPUT_SELECTORS = [
    'input[name="age"]',
    'input[type="number"][name="age"]',
    'input[type="text"][name="age"]',
    '[role="spinbutton"][data-type="year"]',
].join(', ');

// 按钮选择器
const CONTINUE_BUTTON_SELECTORS = 'button[type="submit"], input[type="submit"]';

const SIGNUP_ENTRY_TRIGGER_PATTERN = /sign\s*up|register|create\s+account|get\s+started|sign\s*in|log\s*in|continue|登录|注册/i;
const SIGNUP_SWITCH_TO_EMAIL_PATTERN = /continue\s+with\s+email|use\s+email|email\s+address|电子邮件|邮箱|sign\s*in\s+with\s+email/i;
const SIGNUP_PHONE_PATTERN = /phone|mobile|手机|电话/i;
const LOGIN_ENTRY_PATTERN = /log\s*in|sign\s*in|sign\s*up|登录|注册|continue|get\s+started/i;

/**
 * 页面文本快照
 */
function getPageTextSnapshot(page) {
    return page.evaluate(() =>
        (document.body?.innerText || document.body?.textContent || '').replace(/\s+/g, ' ').trim()
    );
}

/**
 * 获取所有可见操作按钮
 */
function getAllVisibleActions(page) {
    return page.evaluate(() => {
        function isVisibleElement(el) {
            if (!el) return false;
            const style = window.getComputedStyle(el);
            const rect = el.getBoundingClientRect();
            return style.display !== 'none'
                && style.visibility !== 'hidden'
                && rect.width > 0
                && rect.height > 0;
        }

        function isActionEnabled(el) {
            return Boolean(el)
                && !el.disabled
                && el.getAttribute('aria-disabled') !== 'true';
        }

        function getActionText(el) {
            return [
                el?.textContent,
                el?.value,
                el?.getAttribute?.('aria-label'),
                el?.getAttribute?.('title'),
            ]
                .filter(Boolean)
                .join(' ')
                .replace(/\s+/g, ' ')
                .trim();
        }

        function getSelector(el) {
            if (!el) return '';
            if (el.id && el.id.trim()) return `#${CSS.escape(el.id.trim())}`;
            if (el.name && el.name.trim()) return `${el.tagName.toLowerCase()}[name="${el.name.trim()}"]`;
            if (el.className && typeof el.className === 'string' && el.className.trim()) {
                const firstClass = el.className.trim().split(/\s+/)[0];
                if (firstClass) return `${el.tagName.toLowerCase()}.${firstClass}`;
            }
            return el.tagName.toLowerCase();
        }

        const candidates = document.querySelectorAll(
            'a, button, [role="button"], [role="link"], input[type="button"], input[type="submit"]'
        );
        return Array.from(candidates)
            .filter(el => {
                const style = window.getComputedStyle(el);
                const rect = el.getBoundingClientRect();
                return style.display !== 'none'
                    && style.visibility !== 'hidden'
                    && rect.width > 0
                    && rect.height > 0
                    && !el.disabled
                    && el.getAttribute('aria-disabled') !== 'true';
            })
            .map(el => ({
                tag: el.tagName.toLowerCase(),
                text: getActionText(el).slice(0, 80),
                selector: getSelector(el),
            }));
    });
}

/**
 * 生成元素的选择器（优先使用 id/class/tag，兼容复杂选择器）
 */
function getSelector(el) {
    if (!el) return '';
    if (el.id && el.id.trim()) return `#${CSS.escape(el.id.trim())}`;
    if (el.name && el.name.trim()) return `${el.tagName.toLowerCase()}[name="${el.name.trim()}"]`;
    if (el.className && typeof el.className === 'string' && el.className.trim()) {
        const firstClass = el.className.trim().split(/\s+/)[0];
        if (firstClass) return `${el.tagName.toLowerCase()}.${firstClass}`;
    }
    return el.tagName.toLowerCase();
}

/**
 * 检测是否已登录 ChatGPT 首页
 */
async function isLikelyLoggedInChatgptHome(page) {
    try {
        const url = page.url();
        const parsed = new URL(url);
        const host = parsed.hostname.toLowerCase();
        if (!['chatgpt.com', 'www.chatgpt.com'].includes(host)) {
            return false;
        }
        const path = parsed.pathname;
        if (/^\/(?:auth\/|create-account\/|email-verification|log-in|add-phone)/i.test(path)) {
            return false;
        }
        const bodyText = await getPageTextSnapshot(page);
        if (!/log\s*in|sign\s*in|登录/i.test(bodyText.substring(0, 200))) {
            return true;
        }
        return false;
    } catch {
        return false;
    }
}

/**
 * inspectSignupEntryState - 检测页面当前状态
 * 返回: { state, hasEmailInput, hasPasswordInput, hasOtpInput, hasNameInput, signupTrigger, continueButton }
 *
 * 注意：所有工具函数都内联在 evaluate 中，因为 page.evaluate 运行在浏览器上下文
 */
async function inspectSignupEntryState(page) {
    return page.evaluate(() => {
        function isVisibleElement(el) {
            if (!el) return false;
            const style = window.getComputedStyle(el);
            const rect = el.getBoundingClientRect();
            return style.display !== 'none'
                && style.visibility !== 'hidden'
                && rect.width > 0
                && rect.height > 0;
        }

        function isActionEnabled(el) {
            return Boolean(el)
                && !el.disabled
                && el.getAttribute('aria-disabled') !== 'true';
        }

        function getActionText(el) {
            return [
                el?.textContent,
                el?.value,
                el?.getAttribute?.('aria-label'),
                el?.getAttribute?.('title'),
            ]
                .filter(Boolean)
                .join(' ')
                .replace(/\s+/g, ' ')
                .trim();
        }

        function getSelector(el) {
            if (!el) return '';
            if (el.id && el.id.trim()) return `#${CSS.escape(el.id.trim())}`;
            if (el.name && el.name.trim()) return `${el.tagName.toLowerCase()}[name="${el.name.trim()}"]`;
            if (el.className && typeof el.className === 'string' && el.className.trim()) {
                const firstClass = el.className.trim().split(/\s+/)[0];
                if (firstClass) return `${el.tagName.toLowerCase()}.${firstClass}`;
            }
            return el.tagName.toLowerCase();
        }

        const SIGNUP_ENTRY_TRIGGER_PATTERN = /sign\s*up|register|create\s+account|get\s+started|sign\s*in|log\s*in|continue|登录|注册/i;
        const SIGNUP_SWITCH_TO_EMAIL_PATTERN = /continue\s+with\s+email|use\s+email|email\s+address|电子邮件|邮箱|sign\s*in\s+with\s+email/i;

        const result = {
            state: 'unknown',
            url: location.href,
            hasEmailInput: false,
            hasPasswordInput: false,
            hasOtpInput: false,
            hasNameInput: false,
            hasAgeInput: false,
            signupTrigger: null,
            switchToEmailTrigger: null,
            continueButton: null,
            displayedEmail: '',
        };

        // 检测 Google OAuth
        if (location.hostname.includes('accounts.google.com')) {
            result.state = 'google_oauth';
        }

        // 检测邮箱输入框
        const emailSelectors = [
            'input[type="email"]',
            'input[autocomplete="email"]',
            'input[autocomplete="username"]',
            'input[name="email"]',
            'input[name="username"]',
            'input[placeholder*="email" i]',
            'input[aria-label*="email" i]',
        ];
        for (const sel of emailSelectors) {
            const el = document.querySelector(sel);
            if (el && isVisibleElement(el)) {
                result.hasEmailInput = true;
                result.state = 'email_entry';
                break;
            }
        }

        // 检测密码输入框
        const pwdInput = document.querySelector('input[name="password"]');
        if (pwdInput && isVisibleElement(pwdInput)) {
            result.state = 'password_page';
            result.hasPasswordInput = true;
            const bodyText = (document.body?.innerText || '').replace(/\s+/g, ' ').trim();
            const matches = bodyText.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi);
            result.displayedEmail = matches?.[0] || '';
        }

        // 检测验证码输入框
        const otpSelectors = [
            'input[name="code"]',
            'input[autocomplete="one-time-code"]',
            'input[type="text"][maxlength="6"]',
            'input[inputmode="numeric"]',
        ];
        for (const sel of otpSelectors) {
            const el = document.querySelector(sel);
            if (el && isVisibleElement(el)) {
                result.hasOtpInput = true;
                if (result.state === 'unknown') result.state = 'verification_page';
                break;
            }
        }

        // 检测姓名输入框
        const nameSelectors = ['input[name="name"]', 'input[autocomplete="name"]'];
        for (const sel of nameSelectors) {
            const el = document.querySelector(sel);
            if (el && isVisibleElement(el)) {
                result.hasNameInput = true;
                if (result.state === 'unknown') result.state = 'profile_page';
                break;
            }
        }

        // 检测年龄输入框
        const ageSelectors = ['input[name="age"]', 'input[type="number"][name="age"]'];
        for (const sel of ageSelectors) {
            const el = document.querySelector(sel);
            if (el && isVisibleElement(el)) {
                result.hasAgeInput = true;
                break;
            }
        }

        // 检测注册入口触发按钮
        if (result.state === 'unknown') {
            const candidates = document.querySelectorAll('a, button, [role="button"]');
            for (const el of candidates) {
                if (!isActionEnabled(el)) continue;
                const text = getActionText(el);
                if (text && SIGNUP_ENTRY_TRIGGER_PATTERN.test(text)) {
                    result.signupTrigger = { text: text.slice(0, 80), selector: getSelector(el) };
                    result.state = 'entry_home';
                    break;
                }
            }
        }

        // 检测"改用邮箱登录"按钮
        if (result.state === 'unknown') {
            const candidates = document.querySelectorAll('a, button, [role="button"]');
            for (const el of candidates) {
                if (!isActionEnabled(el)) continue;
                const text = getActionText(el);
                if (text && SIGNUP_SWITCH_TO_EMAIL_PATTERN.test(text)) {
                    result.switchToEmailTrigger = { text: text.slice(0, 80), selector: getSelector(el) };
                    result.state = 'email_choice_entry';
                    break;
                }
            }
        }

        // 检测继续/提交按钮，优先使用 primary 样式的按钮
        const buttons = document.querySelectorAll('button[type="submit"], input[type="submit"]');
        let targetBtn = null;
        // 优先找 btn-primary（主要操作按钮，如登录/继续）
        const primaryBtn = Array.from(buttons).find(b => {
            const cls = b.className || '';
            return typeof cls === 'string' && cls.includes('btn-primary') && isActionEnabled(b);
        });
        if (primaryBtn) {
            targetBtn = primaryBtn;
        } else {
            // 回退：找第一个可见的提交按钮
            targetBtn = Array.from(buttons).find(isActionEnabled) || null;
        }
        if (targetBtn) {
            const cls = targetBtn.className || '';
            const isPrimary = typeof cls === 'string' && cls.includes('btn-primary');
            result.continueButton = {
                text: getActionText(targetBtn).slice(0, 40),
                selector: isPrimary
                    ? `button.btn-primary[type="submit"]`
                    : getSelector(targetBtn),
                isPrimary,
            };
        }

        return result;
    });
}

// ==================== 核心自动化函数 ====================

/**
 * ensureSignupEntryReady - 等待注册入口就绪
 * 自动点击触发按钮直到邮箱输入框出现或超时就绪
 * 返回最终页面状态
 */
async function ensureSignupEntryReady(page, options = {}) {
    const {
        timeout = 25000,
        autoOpenEntry = true,
        logFn = console.log,
        snap = null,
    } = options;

    const deadline = Date.now() + timeout;
    let clickAttempts = 0;
    const maxClickAttempts = 5;
    let lastClickAt = 0;

    while (Date.now() < deadline) {
        let snapshot;
        try {
            snapshot = await inspectSignupEntryState(page);
        } catch (e) {
            if (/target.*closed|page.*closed|browser.*closed/i.test(e.message)) {
                logFn(`页面已关闭，入口等待中断`);
                return { ready: false, state: 'page_closed', snapshot: null };
            }
            logFn(`检查页面状态失败: ${e.message}，重试...`);
            await sleep(500);
            continue;
        }

        if (snapshot.state === 'email_entry' || snapshot.state === 'password_page') {
            return { ready: true, state: snapshot.state, snapshot };
        }

        // 手机号输入模式 -> 点击"改用邮箱"切换
            if (snapshot.state === 'unknown' && snapshot.switchToEmailTrigger) {
            if (Date.now() - lastClickAt >= 1500) {
                try {
                    logFn(`切换到邮箱入口: "${snapshot.switchToEmailTrigger.text}"`);
                    await humanPause(350, 900);
                    await simulateClick(page, snapshot.switchToEmailTrigger.selector);
                    lastClickAt = Date.now();
                    if (snap) await snap(`ensure-switch-to-email`);
                    await sleep(250);
                } catch (e) {
                    if (/target.*closed|page.*closed|browser.*closed/i.test(e.message)) {
                        logFn(`页面在点击切换邮箱入口时关闭`);
                        return { ready: false, state: 'page_closed', snapshot: null };
                    }
                    logFn(`点击切换邮箱入口失败: ${e.message}`);
                }
            }
            continue;
        }

        // 入口首页 -> 自动点击注册/登录触发按钮
        if (snapshot.state === 'entry_home' && autoOpenEntry && snapshot.signupTrigger) {
            if (Date.now() - lastClickAt >= 3000) {
                if (clickAttempts >= maxClickAttempts) {
                    logFn(`入口触发重试已达 ${maxClickAttempts} 次上限`);
                    return { ready: false, state: 'entry_home', snapshot };
                }
                try {
                    clickAttempts++;
                    logFn(`点击入口触发按钮 (${clickAttempts}/${maxClickAttempts}): "${snapshot.signupTrigger.text}"`);
                    await humanPause(350, 900);
                    if (snap) await snap(`ensure-click-trigger-${clickAttempts}`);
                    await simulateClick(page, snapshot.signupTrigger.selector);
                    lastClickAt = Date.now();
                    if (snap) await snap(`ensure-after-trigger-click-${clickAttempts}`);
                    await sleep(3000);
                } catch (e) {
                    if (/target.*closed|page.*closed|browser.*closed/i.test(e.message)) {
                        logFn(`页面在点击入口触发按钮时关闭`);
                        return { ready: false, state: 'page_closed', snapshot: null };
                    }
                    logFn(`点击入口触发按钮失败: ${e.message}`);
                }
            }
            continue;
        }

        // 已登录
        if (await isLikelyLoggedInChatgptHome(page)) {
            return { ready: true, state: 'logged_in', snapshot };
        }

        await sleep(250);
    }

    const finalSnapshot = await inspectSignupEntryState(page);
    logFn(`入口等待超时，状态: ${finalSnapshot.state}`);
    return { ready: false, state: finalSnapshot.state, snapshot: finalSnapshot };
}

/**
 * fillSignupEmailAndContinue - 填写邮箱并点击继续（支持重试）
 * 如果点击后未进入验证页面，刷新页面重新输入
 */
async function fillSignupEmailAndContinue(page, email, options = {}) {
    const { logFn = console.log, maxRetries = 2, snap = null } = options;

    const isVerificationState = (url) => {
        if (!url) return false;
        if (url.includes('/email-verification') || url.includes('auth.openai.com/verify')) return true;
        if (url.includes('/password') || url.includes('/auth/password')) return true;
        if (url.includes('/add-phone') || url.includes('/phone')) return true;
        if (url.includes('/profile') || url.includes('/about-you')) return true;
        if (url.includes('accounts.google.com')) return true;
        if (url.includes('auth.openai.com/api/accounts/authorize')) return true;
        return false;
    };

    for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
        logFn(`--- 尝试 ${attempt}/${maxRetries + 1} ---`);

        if (snap) await snap(`fill-att${attempt}-before-email-check`);

        // 刷新后或首次进入时，等待 Continue 按钮出现再继续（确保页面完全渲染）
        const continueSel = 'button.btn-primary[type="submit"]';
        try {
            await page.waitForSelector(continueSel, { state: 'visible', timeout: 15000 });
            logFn(`Continue 按钮已出现，等待 1s 稳定...`);
            await sleep(1000);
        } catch (_) {
            logFn(`等待 Continue 按钮超时`);
        }

        // 检测是否为选择登录方式页面（有 Continue with Google/Apple/Phone 等选项）
        // 如果是，跳过等待 Email address 按钮（React 懒加载不可靠），直接等待邮箱输入框
        try {
            const hasGoogleBtn = await page.locator('button, [role="button"], a').filter({ hasText: /continue with google/i }).first().isVisible({ timeout: 2000 }).catch(() => false);
            if (hasGoogleBtn) {
                logFn(`检测到登录方式选择页，直接等待邮箱输入框`);
            }
        } catch (_) {}

        // 等待邮箱输入框就绪
        try {
            await page.waitForFunction(
                () => document.querySelector('input[type="email"], input[autocomplete="email"], input[name="email"]') !== null,
                { timeout: 15000 }
            );
            await sleep(800);
        } catch (_) {
            logFn(`等待邮箱输入框超时`);
            if (snap) await snap(`fill-att${attempt}-email-timeout`);
            if (attempt > maxRetries) throw new Error('邮箱输入框未出现');
            await page.reload().catch(() => {});
            await sleep(2000);
            continue;
        }

        if (snap) await snap(`fill-att${attempt}-before-fill`);

        // 填写邮箱
        const emailSelectors = [
            'input[type="email"]',
            'input[autocomplete="email"]',
            'input[autocomplete="username"]',
            'input[name="email"]',
            'input[name="username"]',
            'input[placeholder*="email" i]',
        ];

        let filled = false;
        for (const sel of emailSelectors) {
            const visible = await page.locator(sel).first().isVisible().catch(() => false);
            if (visible) {
                await humanPause(200, 500);
                const el = page.locator(sel).first();
                await el.click({ clickCount: 3 }).catch(() => {});
                await el.fill(email).catch(async () => {
                    await page.evaluate(({ sel, val }) => {
                        const el = document.querySelector(sel);
                        if (!el) return;
                        const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
                        nativeSetter.call(el, val);
                        el.dispatchEvent(new Event('input', { bubbles: true }));
                        el.dispatchEvent(new Event('change', { bubbles: true }));
                    }, { sel, val: email });
                });
                filled = true;
                logFn(`邮箱已填写 (${sel})`);
                if (snap) await snap(`fill-att${attempt}-after-fill`);
                break;
            }
        }

        if (!filled) {
            logFn(`找不到邮箱输入框`);
            if (snap) await snap(`fill-att${attempt}-no-input`);
            if (attempt > maxRetries) throw new Error('找不到邮箱输入框');
            await page.reload().catch(() => {});
            await sleep(2000);
            continue;
        }

        await humanPause(300, 600);

        // 尝试表单提交（最可靠，直接触发 React 的 onSubmit）
        let submitted = false;
        try {
            submitted = await page.evaluate((email) => {
                const form = document.querySelector('form');
                if (!form) return false;
                const input = form.querySelector('input[type="email"], input[name="email"]');
                if (!input) return false;
                // 触发 React 事件
                const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
                nativeSetter.call(input, email);
                input.dispatchEvent(new Event('input', { bubbles: true }));
                input.dispatchEvent(new Event('change', { bubbles: true }));
                form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
                return true;
            }, email);
            if (submitted) {
                logFn(`表单已提交，等待导航...`);
                try {
                    await page.waitForURL(url => !url.includes('/auth/login') && !url.includes('/log-in'), { timeout: 10000 });
                } catch (_) {
                    await sleep(3000);
                }
                const urlAfterSubmit = page.url();
                logFn(`表单提交后 URL: ${urlAfterSubmit}`);
                if (isVerificationState(urlAfterSubmit)) {
                    logFn(`表单提交后已到达验证码页面`);
                    return { submitted: true, state: 'ok', url: urlAfterSubmit };
                }
            }
        } catch (_) {}

        if (!submitted) {
            // 找按钮并点击，使用动态选择器
            let snapshot;
            try {
                snapshot = await inspectSignupEntryState(page);
            } catch (e) {
                if (/target.*closed|page.*closed|browser.*closed/i.test(e.message)) {
                    throw new Error(`页面在检测按钮时已关闭`);
                }
                throw e;
            }
            const btnSel = snapshot.continueButton?.selector || 'button[type="submit"]';
            logFn(`点击继续按钮: "${snapshot.continueButton?.text || btnSel}" (isPrimary=${snapshot.continueButton?.isPrimary})`);
            if (snap) await snap(`fill-att${attempt}-before-click`);

            const clickSel = btnSel;
            let clicked = false;

            let btnReady = false;
            for (let w = 1; w <= 30; w++) {
                try {
                    const ready = await page.evaluate((sel) => {
                        const btn = document.querySelector(sel);
                        if (!btn) return false;
                        const style = window.getComputedStyle(btn);
                        const rect = btn.getBoundingClientRect();
                        const visible = style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
                        const enabled = !btn.disabled && btn.getAttribute('aria-disabled') !== 'true';
                        return visible && enabled;
                    }, clickSel);
                    if (ready) {
                        btnReady = true;
                        logFn(`按钮已可交互 (${w * 500}ms)，等待 500ms 稳定后点击...`);
                        await sleep(500);
                        break;
                    }
                } catch (_) {}
                if (w % 4 === 0) logFn(`等待按钮可交互... (${w}/30)`);
                await sleep(500);
            }
            if (!btnReady) {
                logFn(`按钮未能在 15s 内变为可交互，继续尝试点击...`);
            }

            // JS click
            try {
                clicked = await page.evaluate((sel) => {
                    const el = document.querySelector(sel);
                    if (!el) return false;
                    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true }));
                    return true;
                }, clickSel);
            } catch (_) {}
            if (!clicked) {
                try {
                    clicked = await page.evaluate((sel) => {
                        const el = document.querySelector(sel);
                        if (!el) return false;
                        const rect = el.getBoundingClientRect();
                        if (rect.width === 0 || rect.height === 0) return false;
                        el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 }));
                        return true;
                    }, clickSel);
                } catch (_) {}
            }
            // Playwright click fallback
            if (!clicked) {
                logFn(`JS 点击失败，尝试 Playwright`);
                for (let t = 0; t < 3; t++) {
                    try {
                        const el = page.locator(clickSel).first();
                        if (await el.isVisible({ timeout: 2000 })) {
                            await el.click({ timeout: 5000 });
                            clicked = true;
                            break;
                        }
                    } catch (_) {}
                    await sleep(1000);
                }
            }
            if (!clicked) {
                logFn(`点击失败`);
            }
            if (snap) await snap(`fill-att${attempt}-after-click`);

            // 等待导航
            await sleep(2000);
            const intermediateUrl = page.url();
            if (isVerificationState(intermediateUrl)) {
                return { submitted: true, state: 'ok', url: intermediateUrl };
            }

            let navigatedUrl = null;
            try {
                navigatedUrl = await Promise.race([
                    page.waitForURL(url => isVerificationState(String(url)), { timeout: 30000 }),
                    new Promise(r => setTimeout(() => r(null), 30000))
                ]);
            } catch (_) {}

            const finalUrl = page.url();
            const targetUrl = navigatedUrl || finalUrl;

            if (snap) await snap(`fill-att${attempt}-after-nav`);

            if (isVerificationState(targetUrl)) {
                logFn(`导航成功: ${targetUrl}`);
                if (targetUrl.includes('accounts.google.com') || targetUrl.includes('auth.openai.com/api/accounts/authorize')) {
                    return { submitted: true, state: 'google_oauth', url: targetUrl };
                }
                return { submitted: true, state: 'ok', url: targetUrl };
            }

            const bodyText = await getPageTextSnapshot(page).catch(() => '');
            if (/not\s*(a\s*)?(valid|real)|invalid\s*email|organization|this\s*email|does\s*not\s*belong|unusable|already\s*registered|already\s*exists/i.test(bodyText)) {
                throw new Error(`邮箱不可用: ${bodyText.substring(0, 200)}`);
            }

            logFn(`未进入验证页面 (URL: ${finalUrl})，刷新重试...`);
            if (snap) await snap(`fill-att${attempt}-retry`);
            try {
                await page.reload({ waitUntil: 'networkidle' });
                await sleep(2000);
            } catch (_) {
                try { await page.goto('https://chatgpt.com/auth/login', { waitUntil: 'networkidle' }); } catch (_) {}
                await sleep(2000);
            }
            try {
                await page.waitForSelector(continueSel, { state: 'visible', timeout: 15000 });
                logFn(`刷新后 Continue 按钮已出现，等待 1s 稳定...`);
                await sleep(1000);
            } catch (_) {
                logFn(`刷新后等待 Continue 按钮超时`);
            }
        }
    }

    throw new Error(`超过最大重试次数 (${maxRetries + 1})`);
}

/**
 * 等待验证码输入框出现
 */
async function waitForOtpInput(page, options = {}) {
    const { timeout = 60000, logFn = console.log, snap = null } = options;
    const deadline = Date.now() + timeout;

    while (Date.now() < deadline) {
        const url = page.url();
        if (url.includes('accounts.google.com')) {
            logFn(`检测到 Google OAuth 页面`);
            return { type: 'google_oauth' };
        }

        const snapshot = await inspectSignupEntryState(page);

        if (snapshot.state === 'verification_page' || snapshot.hasOtpInput) {
            // 分格验证码（6个独立 input）
            const splitInputs = await page.locator('input[maxlength="1"]').count();
            if (splitInputs >= 6) {
                logFn(`检测到分格验证码输入框 (${splitInputs} 个)`);
                return { type: 'split', selectors: [] };
            }
            return { type: 'single', snapshot };
        }

        // 已登录
        if (await isLikelyLoggedInChatgptHome(page)) {
            if (snap) await snap('otp-check-loggedin');
            return { type: 'already_logged_in' };
        }

        // Google OAuth
        if (snapshot.state === 'google_oauth' || (snapshot.url && snapshot.url.includes('accounts.google.com'))) {
            if (snap) await snap('otp-check-google-oauth');
            return { type: 'google_oauth' };
        }

        // 已进入注册资料页
        if (snapshot.state === 'profile_page') {
            if (snap) await snap('otp-check-profile-page');
            return { type: 'profile_page' };
        }

        await sleep(300);
    }
    return null;
}

/**
 * 填写验证码（支持单输入框和分格输入框）
 */
async function fillVerificationCode(page, code, options = {}) {
    const { logFn = console.log } = options;

    // 分格验证码
    const splitCount = await page.locator('input[maxlength="1"]').count();
    if (splitCount >= 6) {
        logFn(`填写分格验证码: ${code}`);
        await page.evaluate(({ digitCode }) => {
            const inputs = Array.from(document.querySelectorAll('input[maxlength="1"]')).slice(0, 6);
            inputs.forEach((input, i) => {
                const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
                nativeSetter.call(input, digitCode[i] || '');
                input.dispatchEvent(new Event('input', { bubbles: true }));
            });
        }, { digitCode: code });
        await sleep(800);
        // 查找提交按钮
        const submitBtn = await page.locator('button[type="submit"]').isVisible().catch(() => false);
        if (submitBtn) {
            await humanPause(450, 1200);
            await page.locator('button[type="submit"]').first().click().catch(() => {});
            logFn(`分格验证码已提交`);
        }
        return;
    }

    // 普通验证码
    const otpSelectors = [
        'input[name="code"]',
        'input[autocomplete="one-time-code"]',
        'input[inputmode="numeric"]',
    ];

    for (const sel of otpSelectors) {
        const visible = await page.locator(sel).first().isVisible().catch(() => false);
        if (visible) {
            logFn(`填写验证码: ${code}`);
            await page.evaluate(({ selector, codeVal }) => {
                const el = document.querySelector(selector);
                if (!el) return;
                const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
                nativeSetter.call(el, codeVal);
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
            }, { selector: sel, codeVal: code });
            await sleep(800);
            await page.locator('button[type="submit"]').first().click().catch(() => {});
            logFn(`验证码已提交`);
            return;
        }
    }

    throw new Error('找不到验证码输入框');
}

/**
 * 检测验证码错误
 */
async function isVerificationCodeIncorrect(page) {
    return page.evaluate(() => {
        const text = (document.body?.innerText || '').replace(/\s+/g, ' ').toLowerCase();
        return /code\s+incorrect|invalid\s+code|incorrect\s+code|代码不正确|验证码错误/i.test(text);
    });
}

/**
 * fillNameAndBirthday - 填写姓名 + 生日/年龄
 */
async function fillNameAndBirthday(page, firstName, lastName, year, month, day, options = {}) {
    const { logFn = console.log } = options;
    const fullName = `${firstName} ${lastName}`;
    const age = new Date().getFullYear() - Number(year);

    logFn(`填写姓名: ${fullName}, 年龄: ${age}`);

    // 填姓名（单字段全名）
    const nameSelectors = ['input[name="name"]', 'input[autocomplete="name"]'];
    let nameFilled = false;
    for (const sel of nameSelectors) {
        const visible = await page.locator(sel).first().isVisible().catch(() => false);
        if (visible) {
            await page.evaluate(({ selector, nameVal }) => {
                const el = document.querySelector(selector);
                if (!el) return;
                const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
                nativeSetter.call(el, nameVal);
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
            }, { selector: sel, nameVal: fullName });
            nameFilled = true;
            logFn(`姓名已填写`);
            break;
        }
    }

    if (!nameFilled) {
        throw new Error('找不到姓名输入框');
    }

    await sleep(500);

    // 填年龄或生日
    // 方式1：直接年龄 input
    const ageSelectors = ['input[name="age"]', 'input[type="number"][name="age"]'];
    let birthdayFilled = false;
    for (const sel of ageSelectors) {
        const visible = await page.locator(sel).first().isVisible().catch(() => false);
        if (visible) {
            await page.evaluate(({ selector, ageVal }) => {
                const el = document.querySelector(selector);
                if (!el) return;
                const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
                nativeSetter.call(el, String(ageVal));
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
            }, { selector: sel, ageVal: age });
            birthdayFilled = true;
            logFn(`年龄已填写: ${age}`);
            break;
        }
    }

    // 方式2：React Aria 年/月/日下拉
    if (!birthdayFilled) {
        const yearSpinners = await page.locator('[role="spinbutton"][data-type="year"]').count();
        if (yearSpinners > 0) {
            logFn(`检测到 React 年月日选择器`);
            await page.evaluate(({ yr }) => {
                const sp = document.querySelector('[role="spinbutton"][data-type="year"]');
                if (sp) {
                    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
                    setter.call(sp, String(yr));
                    sp.dispatchEvent(new Event('input', { bubbles: true }));
                    sp.dispatchEvent(new Event('change', { bubbles: true }));
                }
            }, { yr: String(year) });
            await sleep(200);

            const monthSp = await page.locator('[role="spinbutton"][data-type="month"]').count();
            if (monthSp > 0) {
                await page.evaluate(({ mo }) => {
                    const sp = document.querySelector('[role="spinbutton"][data-type="month"]');
                    if (sp) {
                        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
                        setter.call(sp, String(mo));
                        sp.dispatchEvent(new Event('input', { bubbles: true }));
                        sp.dispatchEvent(new Event('change', { bubbles: true }));
                    }
                }, { mo: String(month) });
                await sleep(200);
            }

            const daySp = await page.locator('[role="spinbutton"][data-type="day"]').count();
            if (daySp > 0) {
                await page.evaluate(({ d }) => {
                    const sp = document.querySelector('[role="spinbutton"][data-type="day"]');
                    if (sp) {
                        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
                        setter.call(sp, String(d));
                        sp.dispatchEvent(new Event('input', { bubbles: true }));
                        sp.dispatchEvent(new Event('change', { bubbles: true }));
                    }
                }, { d: String(day) });
            }
            birthdayFilled = true;
            logFn(`React 生日选择器已填写: ${year}-${month}-${day}`);
        }
    }

    // 方式3：hidden birthday input
    if (!birthdayFilled) {
        const hasHiddenBirthday = await page.evaluate(() => !!document.querySelector('input[name="birthday"]'));
        if (hasHiddenBirthday) {
            await page.evaluate(({ bday }) => {
                const el = document.querySelector('input[name="birthday"]');
                if (el) {
                    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
                    setter.call(el, bday);
                    el.dispatchEvent(new Event('input', { bubbles: true }));
                    el.dispatchEvent(new Event('change', { bubbles: true }));
                }
            }, { bday: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` });
            birthdayFilled = true;
            logFn(`隐藏生日字段已填写: ${year}-${month}-${day}`);
        }
    }

    if (!birthdayFilled) {
        logFn(`警告: 未能填写生日/年龄字段`);
    }

    await sleep(500);

    // 点击提交按钮
    const submitBtn = await page.locator('button[type="submit"]').first().isVisible().catch(() => false);
    if (submitBtn) {
        logFn(`点击提交按钮完成注册资料`);
        await humanPause(450, 1200);
        await page.locator('button[type="submit"]').first().click().catch(() => {});
    }

    return { nameFilled, birthdayFilled };
}

/**
 * 检测是否在注册资料页（about-you）
 */
async function isAboutYouPage(page) {
    try {
        const url = page.url();
        // 排除 Chrome 错误页（chrome-error: URL 不是标准 URL，会被当作 about-you 误判）
        if (url.startsWith('chrome-error:')) {
            return false;
        }
        return /\/about-you|\/signup\/profile|\/create-account\/profile/i.test(url);
    } catch {
        return false;
    }
}

/**
 * 检测是否在验证码页面
 */
async function isVerificationPage(page) {
    try {
        const url = page.url();
        if (/email-verification|verify|code/i.test(url)) return true;
        const bodyText = await getPageTextSnapshot(page);
        return /check\s+your\s+inbox|输入验证码|verification|resend/i.test(bodyText);
    } catch {
        return false;
    }
}

/**
 * 检测是否在密码页
 */
async function isPasswordPage(page) {
    try {
        const url = page.url();
        if (/password/i.test(url)) return true;
        const pwdInput = await page.locator('input[name="password"]').isVisible().catch(() => false);
        return pwdInput;
    } catch {
        return false;
    }
}

module.exports = {
    sleep,
    humanPause,
    randomDelay,
    isVisibleElement,
    isActionEnabled,
    getActionText,
    getPageTextSnapshot,
    getAllVisibleActions,
    inspectSignupEntryState,
    isLikelyLoggedInChatgptHome,
    ensureSignupEntryReady,
    fillSignupEmailAndContinue,
    waitForOtpInput,
    fillVerificationCode,
    isVerificationCodeIncorrect,
    fillNameAndBirthday,
    isAboutYouPage,
    isVerificationPage,
    isPasswordPage,
};
