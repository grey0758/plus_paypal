/**
 * PayPal 支付流程测试脚本 V6 - 完全按照 plus_gopay 流程重构
 * 
 * 使用 plus_paypal 的模块（数据库、信用卡、短信、浏览器）
 * 流程完全参考 plus_gopay/index.js
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { BrowserChannel } = require('./bitbrowser-module/browser-channel');
const db = require('./sqlite-db');
const creditCard = require('./credit-card');
const smsCode = require('./sms-code');

const DEBUG_DIR = path.join(__dirname, 'debug_paypal_payment_v6');
if (!fs.existsSync(DEBUG_DIR)) {
    fs.mkdirSync(DEBUG_DIR, { recursive: true });
}

// ==================== 工具函数 ====================

function randomDelay(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

function randomStr(len = 16) {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let result = '';
    for (let i = 0; i < len; i++) {
        result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
}

async function saveDebugInfo(page, step, data) {
    try {
        const screenshot = await page.screenshot({ fullPage: false }).catch(() => null);
        const html = await page.content().catch(() => '');
        const info = {
            timestamp: new Date().toISOString(),
            url: page.url(),
            step,
            data
        };
        const filename = `${step}_${Date.now()}.json`;
        fs.writeFileSync(path.join(DEBUG_DIR, filename), JSON.stringify(info, null, 2));
        if (screenshot) {
            fs.writeFileSync(path.join(DEBUG_DIR, `${step}_${Date.now()}.png`), screenshot);
        }
    } catch (e) {}
}

// ==================== humanFillInput 函数（plus_gopay 完整版） ====================

async function humanFillInput(page, locator, text, digitsMode = false, fastMode = false) {
    const digitsOnly = (s) => String(s || '').replace(/\D/g, '');

    // —— digitsMode 或 fastMode：模拟「密码管理器粘贴」，瞬时填入
    if (digitsMode || fastMode) {
        let attempt = 0;
        while (attempt < 5) {
            attempt++;
            await locator.waitFor({ state: 'visible', timeout: 50000 });
            const box = await locator.boundingBox().catch(() => null);
            if (box) {
                await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
                page.lastMouseX = box.x + box.width / 2;
                page.lastMouseY = box.y + box.height / 2;
                await page.waitForTimeout(randomDelay(150, 400));
            }
            await locator.click({ clickCount: 3 }).catch(() => {});
            await page.waitForTimeout(randomDelay(60, 160));
            try {
                await locator.fill(text);
            } catch (_) {
                await page.keyboard.press('Control+A').catch(() => {});
                await page.keyboard.press('Delete').catch(() => {});
                await page.keyboard.type(text, { delay: 20 });
            }
            await locator.evaluate((node) => {
                try {
                    node.dispatchEvent(new Event('input', { bubbles: true }));
                    node.dispatchEvent(new Event('change', { bubbles: true }));
                    node.dispatchEvent(new Event('blur', { bubbles: true }));
                } catch (_) {}
            }).catch(() => {});
            await page.waitForTimeout(randomDelay(150, 350));

            const actualValue = await locator.inputValue().catch(() => null);
            const compareOk = digitsMode
                ? (actualValue !== null && digitsOnly(actualValue) === digitsOnly(text))
                : (actualValue !== null && actualValue === text);
            if (compareOk) {
                return;
            }
            console.log(`⚠️ [校验] (${digitsMode ? 'digits' : 'fast'}) 第${attempt}次填写不一致，预期: "${text}"，实际: "${actualValue}"，重填中...`);
        }
        console.warn(`⚠️ [校验] (${digitsMode ? 'digits' : 'fast'}) 多次尝试仍不一致，使用最后一次结果继续`);
        return;
    }

    // —— 普通字段（姓名 / 邮箱 / 地址 / 密码）：保留人手节奏
    let attempt = 0;
    while (true) {
        attempt++;
        await locator.waitFor({ state: 'visible', timeout: 50000 });
        const box = await locator.boundingBox().catch(() => null);
        if (box) {
            await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 20 });
            page.lastMouseX = box.x + box.width / 2;
            page.lastMouseY = box.y + box.height / 2;
            await page.waitForTimeout(randomDelay(200, 500));
        }
        await locator.click();
        await page.waitForTimeout(randomDelay(100, 300));
        for (let i = 0; i < text.length; i++) {
            if (Math.random() < 0.05 && i > 2) {
                await page.keyboard.type('x');
                await page.waitForTimeout(randomDelay(100, 200));
                await page.keyboard.press('Backspace');
                await page.waitForTimeout(randomDelay(150, 300));
            }
            await page.keyboard.type(text[i]);
            let typeDelay = randomDelay(80, 200);
            if (Math.random() < 0.1) typeDelay += randomDelay(300, 800);
            await page.waitForTimeout(typeDelay);
        }
        await page.waitForTimeout(randomDelay(200, 400));

        const actualValue = await locator.inputValue().catch(() => null);
        if (actualValue !== null && actualValue === text) {
            break;
        }
        if (attempt >= 5) {
            console.warn(`⚠️ [校验] 普通字段 5 次重填后仍不一致，预期: "${text}"，实际: "${actualValue}"，继续后续流程`);
            break;
        }
        console.log(`⚠️ [校验] 第${attempt}次填写不一致，预期: "${text}", 实际: "${actualValue}"，清空重填...`);
        await locator.click();
        await page.waitForTimeout(randomDelay(100, 200));
        await page.keyboard.press('Control+A');
        await page.waitForTimeout(randomDelay(80, 150));
        await page.keyboard.press('Delete');
        await page.waitForTimeout(randomDelay(200, 400));
    }
}

// ==================== solveSlider 函数 ====================

async function solveSlider(page) {
    const BUTTON_SELECTORS = [
        "button:has-text('Confirm')",
        "button:has-text('确认您是真人')",
        "button:has-text(\"I'm not a robot\")",
        "button:has-text('Verify')",
        "div.ctp-checkbox-container",
        "#challenge-stage",
        "iframe[title*='hCaptcha' i]",
        "iframe[title*='Turnstile' i]",
        "iframe[src*='hcaptcha']",
        "iframe[src*='turnstile']",
        "iframe[src*='recaptcha']"
    ];
    
    const SLIDER_SELECTORS = [
        "#captcha__frame__bottom .slider",
        "#captcha__frame__bottom .sliderIcon",
        ".sliderContainer .slider",
        ".sliderContainer .sliderIcon",
        ".slider",
        ".sliderIcon",
        "[class*='slider']",
        "[class*='Slider']",
        "[data-testid*='slider']",
        ".geetest_slider_button",
        ".nc_iconfont.btn_slide",
        ".nc_slider",
        "#nc_1_n1z",
        "#challenge-container",
        "[aria-label*='slider' i]",
        "[aria-label*='滑块']",
        "[role='slider']",
        "div:has-text('拖动滑块')",
        "div:has-text('Drag the slider')",
        "p:has-text('Move the slider all the way to the right')"
    ];
    
    const SOFT_WAIT_MS = 8000;
    
    const collectFrames = () => [page, ...page.frames()];
    
    const tryFindFirstVisible = async (selectors) => {
        const deadline = Date.now() + SOFT_WAIT_MS;
        while (Date.now() < deadline) {
            for (const frame of collectFrames()) {
                for (const sel of selectors) {
                    try {
                        const loc = frame.locator(sel).first();
                        if (await loc.isVisible({ timeout: 250 })) {
                            return { frame, selector: sel, locator: loc };
                        }
                    } catch (_) {}
                }
            }
            await page.waitForTimeout(400);
        }
        return null;
    };
    
    try {
        // 1) 简单点击型验证
        const btnHit = await tryFindFirstVisible(BUTTON_SELECTORS);
        if (btnHit) {
            console.log(`🧩 [风控] 检测到验证按钮: ${btnHit.selector}`);
            try {
                const box = await btnHit.locator.boundingBox();
                if (box) {
                    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
                } else {
                    await btnHit.locator.click({ timeout: 2000 }).catch(() => {});
                }
                await page.waitForTimeout(3000);
                console.log("✅ [风控] 验证按钮点击完成。");
                return true;
            } catch (e) {
                console.warn(`⚠️ [风控] 验证按钮点击失败: ${e.message}`);
            }
        }
        
        // 2) 滑块拖动
        const sliderHit = await tryFindFirstVisible(SLIDER_SELECTORS);
        if (sliderHit) {
            const { frame, selector, locator: slider } = sliderHit;
            console.log(`🧩 [风控] 检测到滑块: ${selector}`);
            const box = await slider.boundingBox();
            if (!box) {
                console.warn(`⚠️ [风控] 滑块命中但拿不到 boundingBox，跳过。`);
                return false;
            }
            
            const container = frame.locator(
                "#captcha__frame__bottom .sliderContainer, .sliderContainer, [class*='slider-container'], [class*='SliderContainer'], .geetest_slider, .nc_scale"
            ).first();
            const cBox = (await container.isVisible({ timeout: 200 }).catch(() => false))
                ? await container.boundingBox().catch(() => null)
                : null;
            
            const distance = cBox ? Math.max(0, cBox.width - box.width + 6) : 310;
            const startX = box.x + box.width / 2;
            const startY = box.y + box.height / 2;
            
            await page.mouse.move(startX, startY);
            await page.mouse.down();
            await page.waitForTimeout(400);
            
            const steps = 25;
            for (let i = 1; i <= steps; i += 1) {
                const t = i / steps;
                const ease = 1 - Math.pow(1 - t, 3);
                await page.mouse.move(startX + distance * ease, startY + (Math.random() * 6 - 3));
                await page.waitForTimeout(Math.random() * 15 + 10);
            }
            
            await page.mouse.move(startX + distance + 5, startY + (Math.random() * 4 - 2));
            await page.waitForTimeout(800);
            await page.mouse.up();
            console.log("✅ [风控] 滑块验证处理成功。");
            await page.waitForTimeout(2500);
            return true;
        }
        
        // 3) 检测挑战 iframe
        const knownIframeMatches = [];
        for (const frame of collectFrames()) {
            const url = frame.url() || '';
            if (/hcaptcha|turnstile|recaptcha|captcha|challenge/i.test(url)) {
                knownIframeMatches.push(url);
            }
        }
        if (knownIframeMatches.length) {
            console.warn(`🧩 [风控] 检测到挑战 iframe: ${knownIframeMatches.join(' | ')}`);
        }
    } catch (e) {
        console.warn(`⚠️ [风控] solveSlider 异常: ${e.message}`);
    }
    return false;
}

// ==================== checkCriticalErrors 函数 ====================

async function checkCriticalErrors(page) {
    await page.waitForTimeout(1500);
    
    try {
        const currentUrl = page.url();
        if (currentUrl.includes('/checkoutweb/genericError')) {
            throw new Error('"监测到致命拦截 (Security Block): You have been blocked"');
        }
        
        const allFrames = [page, ...page.frames()];
        for (const frame of allFrames) {
            try {
                const visibleText = await frame.locator(':visible').allTextContents().then(texts => texts.join(' ')).catch(() => "");
                if (!visibleText) continue;
                
                if (visibleText.includes("We couldn't load the security challenge") || 
                    visibleText.includes("You have been blocked") || 
                    visibleText.includes("Return to merchant")) {
                    await saveDebugInfo(page, 'security_blocked', { text: visibleText.substring(0, 500) });
                    throw new Error("监测到致命拦截 (Security Block): You have been blocked");
                }
                
                if (visibleText.includes("different phone number") ||
                    visibleText.includes("We're unable to complete your request") ||
                    visibleText.includes("unable to complete your request")) {
                    await saveDebugInfo(page, 'phone_rejected', { text: visibleText.substring(0, 500) });
                    throw new Error("手机号被拒绝或系统拦截");
                }
                
                if (visibleText.includes("Your account is limited") || 
                    visibleText.includes("Return to merchant")) {
                    await saveDebugInfo(page, 'card_declined', { text: visibleText.substring(0, 500) });
                    throw new Error("银行卡被拒绝 (Card declined)");
                }
            } catch (e) {
                if (e.message.includes("监测到") || e.message.includes("被拒绝") || e.message.includes("拦截")) throw e;
            }
        }
    } catch (e) {
        throw e;
    }
}

// ==================== 核心流程 ====================

async function runStripeCheckout(page) {
    console.log('\n========== Phase 1: Stripe Hosted Checkout ==========');
    
    // 1. 选择 PayPal 支付方式
    console.log('[步骤] 选择 PayPal 支付方式...');
    const paypalRadio = page.locator('input[type="radio"][value*="paypal" i], input[type="radio"][id*="paypal" i]').first();
    try {
        await paypalRadio.waitFor({ state: 'visible', timeout: 15000 });
        await paypalRadio.check({ force: true });
        console.log('✅ 已选择 PayPal');
    } catch (e) {
        // 尝试通过文本找
        const paypalLabel = page.locator('text=/paypal/i').first();
        if (await paypalLabel.isVisible({ timeout: 3000 }).catch(() => false)) {
            await paypalLabel.click().catch(() => {});
            console.log('✅ 已通过文本选择 PayPal');
        }
    }
    
    await page.waitForTimeout(randomDelay(1000, 2000));
    
    // 2. 选择国家为 US
    console.log('[步骤] 选择国家为 US...');
    const countrySelectors = [
        'select[name="countryCode"]',
        'select[name="country"]',
        '#countryCode',
        '#billingCountryCode',
        '[data-testid="country-select"]'
    ];
    
    for (const sel of countrySelectors) {
        try {
            const loc = page.locator(sel).first();
            if (await loc.isVisible({ timeout: 3000 })) {
                await loc.selectOption('US');
                console.log(`✅ 已选择 US via ${sel}`);
                break;
            }
        } catch (_) {}
    }
    
    await page.waitForTimeout(randomDelay(500, 1000));
    
    // 3. 填写地址
    console.log('[步骤] 填写账单地址...');
    
    const addressSelectors = {
        line1: ['input[id="billingAddressLine1"]', 'input[name="billingAddressLine1"]', '#billingAddressLine1'],
        city: ['input[id="billingLocality"]', 'input[name="billingLocality"]', '#billingLocality'],
        postal: ['input[id="billingPostalCode"]', 'input[name="billingPostalCode"]', '#billingPostalCode']
    };
    
    for (const [field, selectors] of Object.entries(addressSelectors)) {
        for (const sel of selectors) {
            try {
                const loc = page.locator(sel).first();
                if (await loc.isVisible({ timeout: 2000 })) {
                    let value = '';
                    if (field === 'line1') value = '5721 Providence Church Rd';
                    if (field === 'city') value = 'Ferrum';
                    if (field === 'postal') value = '24088';
                    
                    await loc.fill(value);
                    console.log(`✅ 已填写 ${field}: ${value}`);
                    break;
                }
            } catch (_) {}
        }
    }
    
    await page.waitForTimeout(randomDelay(500, 1000));
    
    // 4. 勾选协议
    console.log('[步骤] 勾选协议...');
    const checkbox = page.locator('#termsOfServiceConsentCheckbox, input[type="checkbox"]').first();
    if (await checkbox.isVisible({ timeout: 3000 }).catch(() => false)) {
        await checkbox.check({ force: true });
        console.log('✅ 已勾选协议');
    }
    
    await page.waitForTimeout(randomDelay(500, 1000));
    
    // 5. 点击提交
    console.log('[步骤] 点击提交按钮...');
    const submitBtn = page.locator('button[type="submit"]').first();
    if (await submitBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
        await submitBtn.click();
        console.log('✅ 已点击提交按钮');
    }
    
    // 6. 等待跳转到 PayPal
    console.log('[步骤] 等待跳转到 PayPal...');
    try {
        await page.waitForURL('**/paypal.com/**', { timeout: 30000 });
        console.log('✅ 已跳转到 PayPal');
    } catch (e) {
        console.warn('⚠️ 等待 PayPal 超时，检查 URL...');
    }
}

async function runPayPalFlow(page, cardInfo, paypalEmail, phoneData) {
    console.log('\n========== Phase 2: PayPal 账户创建 ==========');
    
    await page.waitForLoadState('domcontentloaded', { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(randomDelay(2000, 4000));
    
    // 先检查滑块
    await solveSlider(page);
    await checkCriticalErrors(page);
    
    // 1. 等待 Create an Account 按钮
    console.log('[步骤] 等待 PayPal 创建账户按钮...');
    
    const tryWaitCreateBtn = async (timeoutMs = 25000) => {
        try {
            await page.getByRole('button', { name: 'Create an Account' }).waitFor({ state: 'visible', timeout: timeoutMs });
            return true;
        } catch (_) {
            return false;
        }
    };
    
    let createBtnReady = await tryWaitCreateBtn(25000);
    let refreshAttempts = 0;
    
    while (!createBtnReady && refreshAttempts < 2) {
        refreshAttempts++;
        console.log(`🔄 [步骤] 未渲染 Create an Account（第 ${refreshAttempts}/2 次刷新）...`);
        try {
            await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
            await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
        } catch (e) {
            console.warn(`⚠️ 刷新失败: ${e.message}`);
        }
        await solveSlider(page).catch(() => {});
        createBtnReady = await tryWaitCreateBtn(25000);
    }
    
    if (!createBtnReady) {
        const currentUrl = page.url();
        if (currentUrl.includes('paypal.com/agreements/approve')) {
            throw new Error(`PayPal 审批页卡住: ${currentUrl}`);
        }
        throw new Error(`PayPal 未渲染创建账户表单 (URL=${currentUrl})`);
    }
    
    await page.waitForTimeout(randomDelay(1500, 3000));
    
    // 2. 点击 Create an Account
    console.log('[步骤] 点击创建账户...');
    const createBtn = page.getByRole('button', { name: 'Create an Account' });
    await createBtn.click();
    console.log('✅ 已点击创建账户');
    
    // 3. 填写邮箱
    console.log('[步骤] 填写 PayPal 邮箱...');
    console.log(`📧 邮箱: ${paypalEmail}`);
    
    // plus_gopay 的选择器
    const emailSelector = '#login_email, input[type="email"][name="email"], input[autocomplete="email"]';
    await page.waitForSelector(emailSelector, { state: 'visible', timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(randomDelay(500, 1000));
    
    const emailField = page.locator(emailSelector).first();
    await humanFillInput(page, emailField, paypalEmail, false, true);
    await page.waitForTimeout(randomDelay(500, 1200));
    
    // 4. 找继续按钮
    console.log('[步骤] 点击继续...');
    
    const findPaypalContinueBtn = async () => {
        const patterns = ['Continue to Payment', 'Next', 'Continue', 'Get Started', 'Set Up Account'];
        for (const name of patterns) {
            const btn = page.getByRole('button', { name: new RegExp(`^${name}$`, 'i') });
            if (await btn.isVisible({ timeout: 3000 }).catch(() => false)) return btn;
        }
        const submitBtn = page.locator('button[type="submit"]').first();
        if (await submitBtn.isVisible({ timeout: 3000 }).catch(() => false)) return submitBtn;
        return null;
    };
    
    let continueBtn = null;
    const continueBtnDeadline = Date.now() + 30000;
    while (Date.now() < continueBtnDeadline) {
        continueBtn = await findPaypalContinueBtn();
        if (continueBtn) break;
        await page.waitForTimeout(1000);
    }
    
    if (!continueBtn) {
        continueBtn = page.locator('button[type="submit"], button').first();
    }
    
    await page.waitForTimeout(randomDelay(800, 1500));
    await continueBtn.click({ force: true });
    console.log('✅ 已提交邮箱');
    
    // 5. 等待支付表单
    console.log('[步骤] 等待支付表单渲染...');
    await page.waitForTimeout(randomDelay(2000, 3500));
    
    const cardLocator = page.locator('#cardNumber');
    const cardWaitDeadline = Date.now() + 90000;
    let cardReady = false;
    
    while (Date.now() < cardWaitDeadline) {
        try {
            if (await cardLocator.isVisible({ timeout: 800 })) {
                cardReady = true;
                break;
            }
        } catch (_) {}
        
        const solved = await solveSlider(page);
        if (solved) {
            await page.waitForTimeout(randomDelay(1500, 2500));
            continue;
        }
        await page.waitForTimeout(800);
    }
    
    if (!cardReady) {
        await cardLocator.waitFor({ state: 'visible', timeout: 5000 });
    }
    
    // 6. 填写银行卡信息
    console.log('[步骤] 填写银行卡信息...');
    await page.mouse.move(randomDelay(300, 700), randomDelay(200, 400), { steps: 15 });
    await page.waitForTimeout(randomDelay(400, 800));
    
    const billing = {
        card: cardInfo.number.replace(/\s/g, ''),
        expiry: cardInfo.expiry,
        cvc: cardInfo.cvc,
        name: cardInfo.name,
        email: paypalEmail,
        address: cardInfo.address || '5721 Providence Church Rd',
        city: cardInfo.city || 'Ferrum',
        state: cardInfo.state || 'VA',
        zip: cardInfo.zip || '24088'
    };
    
    const [first, last] = billing.name.split(' ');
    const paypalFieldOrder = Math.random() > 0.5 ? 'card_first' : 'name_first';
    
    // 填写有效期和 CVC
    const fillExpiryAndCvc = async () => {
        await page.keyboard.press('Tab');
        await page.waitForTimeout(randomDelay(120, 280));
        await page.keyboard.type(billing.expiry, { delay: randomDelay(20, 50) });
        await page.waitForTimeout(randomDelay(150, 350));
        await page.keyboard.press('Tab');
        await page.waitForTimeout(randomDelay(120, 250));
        await page.keyboard.type(billing.cvc, { delay: randomDelay(20, 50) });
        await page.waitForTimeout(randomDelay(200, 500));
    };
    
    if (paypalFieldOrder === 'card_first') {
        await humanFillInput(page, page.locator('#cardNumber'), billing.card, true);
        await page.waitForTimeout(randomDelay(200, 500));
        await fillExpiryAndCvc();
        await humanFillInput(page, page.locator('#firstName'), first || '', false, true);
        await page.waitForTimeout(randomDelay(180, 400));
        await humanFillInput(page, page.locator('#lastName'), last || '', false, true);
    } else {
        await humanFillInput(page, page.locator('#firstName'), first || '', false, true);
        await page.waitForTimeout(randomDelay(180, 400));
        await humanFillInput(page, page.locator('#lastName'), last || '', false, true);
        await page.waitForTimeout(randomDelay(200, 500));
        await humanFillInput(page, page.locator('#cardNumber'), billing.card, true);
        await page.waitForTimeout(randomDelay(200, 500));
        await fillExpiryAndCvc();
    }
    
    await page.waitForTimeout(randomDelay(300, 700));
    
    // 7. 填写邮箱和手机
    console.log('[步骤] 填写邮箱和手机...');
    
    const billingEmailField = page.locator('#email');
    if (await billingEmailField.isVisible().catch(() => false)) {
        await humanFillInput(page, billingEmailField, billing.email, false, true);
        await page.waitForTimeout(randomDelay(180, 400));
    }
    
    const rawPhone = String(phoneData.phone || '').replace(/\D/g, '');
    const localPhone10 = rawPhone.length === 11 && rawPhone.startsWith('1') ? rawPhone.slice(1) : rawPhone;
    console.log(`📱 手机号: ${localPhone10}`);
    
    const phoneField = page.locator('#phone');
    if (await phoneField.isVisible().catch(() => false)) {
        await humanFillInput(page, phoneField, localPhone10, true);
        await page.waitForTimeout(randomDelay(180, 400));
    }
    
    console.log('✅ 银行卡与身份信息填写完成');
    
    // 8. 填写地址（带下拉处理）
    console.log("✍️ [步骤] 正在输入地址并处理联想...");
    const billingLine1 = page.locator('#billingLine1');
    if (await billingLine1.isVisible().catch(() => false)) {
        await humanFillInput(page, billingLine1, billing.address, false, true);
        await page.waitForTimeout(randomDelay(700, 1300));
        
        const addrOption = page.locator('[class*="suggestion"],[class*="autocomplete"] li,.AddressAutocomplete-option').first();
        if (await addrOption.isVisible().catch(() => false)) {
            const optionText = await addrOption.textContent().catch(() => '') || '';
            const isJapanAddress = /JP|Japan|東京|大阪|京都|名古屋|北海道|Osaka|Tokyo|Kyoto|Sapporo/i.test(optionText);
            if (isJapanAddress) {
                console.log("⚠️ [步骤] 检测到联想地址为日本地址，忽略联想...");
                await page.keyboard.press('Escape');
                await page.waitForTimeout(randomDelay(300, 500));
            } else {
                await page.keyboard.press('ArrowDown');
                await page.waitForTimeout(randomDelay(150, 300));
                await page.keyboard.press('Enter');
                console.log("✅ [步骤] 地址联想已选择（PayPal 会自动填 City/State/ZIP）");
            }
        } else {
            await page.keyboard.press('Tab');
        }
        await page.waitForTimeout(randomDelay(300, 700));
    }
    
    // 等待 City/State/ZIP 渲染
    try {
        await page.locator('#billingPostalCode, #billingCity, #billingState').first().waitFor({ state: 'visible', timeout: 8000 });
    } catch (_) {
        console.warn('⚠️ PayPal City/State/ZIP 8s 内未渲染');
    }
    
    // 兜底填 City/State/ZIP
    const pickFirstVisible = async (selectors, perTryMs = 5000) => {
        for (const sel of selectors) {
            const loc = page.locator(sel).first();
            if (await loc.isVisible({ timeout: perTryMs }).catch(() => false)) return loc;
        }
        return null;
    };
    
    const fillUntilSet = async (loc, value, label) => {
        if (!loc) {
            console.warn(`⚠️ PayPal ${label} 没找到可见输入框，跳过`);
            return;
        }
        for (let attempt = 1; attempt <= 3; attempt += 1) {
            const cur = await loc.inputValue().catch(() => '');
            if (cur && cur.trim() === String(value).trim()) {
                console.log(`⏩ [步骤] PayPal ${label} 已为目标值: ${cur.trim()}`);
                return;
            }
            if (cur && cur.trim() && cur.trim() !== String(value).trim()) {
                console.log(`📝 [步骤] PayPal ${label} 当前值=${cur.trim()}，覆盖为目标值=${value}（第${attempt}次）`);
            } else {
                console.log(`📝 [步骤] PayPal 兜底填 ${label}: ${value}（第${attempt}次）`);
            }
            try {
                await loc.click({ clickCount: 3 }).catch(() => {});
                await loc.fill('').catch(() => {});
                await loc.fill(String(value));
                await loc.evaluate((node) => {
                    try {
                        node.dispatchEvent(new Event('input', { bubbles: true }));
                        node.dispatchEvent(new Event('change', { bubbles: true }));
                        node.dispatchEvent(new Event('blur', { bubbles: true }));
                    } catch (_) {}
                }).catch(() => {});
            } catch (e) {
                console.warn(`⚠️ PayPal ${label} fill 失败: ${e.message}`);
            }
            await page.waitForTimeout(randomDelay(250, 500));
        }
    };
    
    // City
    const cityLoc = await pickFirstVisible(['#billingCity', '#city', 'input[name="city"]', 'input[name="billingCity"]']);
    await fillUntilSet(cityLoc, billing.city, '城市');
    
    // State
    const stateLoc = await pickFirstVisible(['#billingState', '#state', 'select[name="state"]', 'select[name="billingState"]']);
    if (stateLoc) {
        for (let attempt = 1; attempt <= 3; attempt += 1) {
            const cur = await stateLoc.inputValue().catch(() => '');
            if (cur && cur.trim() === String(billing.state).trim()) {
                console.log(`⏩ [步骤] PayPal State 已为目标值: ${cur}`);
                break;
            }
            console.log(`📝 [步骤] PayPal ${attempt === 1 && !cur ? '兜底' : '重试'}选 State: ${billing.state}`);
            try {
                await stateLoc.selectOption({ value: billing.state }).catch(async () => {
                    await stateLoc.selectOption({ label: billing.state }).catch(() => {});
                });
                await stateLoc.evaluate((node) => {
                    try {
                        node.dispatchEvent(new Event('change', { bubbles: true }));
                        node.dispatchEvent(new Event('blur', { bubbles: true }));
                    } catch (_) {}
                }).catch(() => {});
            } catch (e) {
                console.warn(`⚠️ PayPal State 选择失败: ${e.message}`);
            }
            await page.waitForTimeout(randomDelay(250, 500));
        }
    }
    
    // ZIP
    const zipLoc = await pickFirstVisible(['#billingPostalCode', '#postalCode', '#zipCode', 'input[name="postalCode"]', 'input[name="zip"]', 'input[name="billingPostalCode"]']);
    await fillUntilSet(zipLoc, billing.zip, 'ZIP');
    
    await page.waitForTimeout(randomDelay(300, 700));
    
    // 9. 填写密码
    console.log('[步骤] 填写密码...');
    const password = 'Pass' + randomStr(8) + '1!';
    const passwordField = page.locator('#password');
    if (await passwordField.isVisible().catch(() => false)) {
        await humanFillInput(page, passwordField, password, false, true);
        console.log(`✅ 已填写密码: ${password.substring(0, 4)}****`);
    }
    
    await page.waitForTimeout(randomDelay(400, 1000));

    // --- 提交前效验机制 ---
    const validateForm = async (page, fields) => {
        console.log("🔍 [效验] 正在进行提交前数据完整性校验...");
        for (const field of fields) {
            const locator = typeof field.selector === 'string' ? page.locator(field.selector) : field.selector;
            if (await locator.isVisible().catch(() => false)) {
                const actualValue = await locator.inputValue().catch(() => "");
                const cleanActual = Boolean(field.digitsMode)
                    ? actualValue.replace(/\D/g, '')
                    : actualValue.replace(/[\s\-\/]/g, '').toLowerCase();
                const cleanExpected = Boolean(field.digitsMode)
                    ? String(field.expectedValue || '').replace(/\D/g, '')
                    : String(field.expectedValue || '').replace(/[\s\-\/]/g, '').toLowerCase();
                if (field.sensitive) {
                    console.log(`🔍 [效验] ${field.name} 实际=${cleanActual} 预期=${cleanExpected}`);
                }
                if (cleanActual !== cleanExpected && field.expectedValue !== "") {
                    console.warn(`[!] [效验失败] ${field.name} 数据不一致! 预期: ${field.expectedValue}, 实际: ${actualValue}。正在修正...`);
                    await humanFillInput(page, locator, field.expectedValue, Boolean(field.digitsMode));
                    await page.waitForTimeout(500);
                } else {
                    console.log(`✅ [效验通过] ${field.name}`);
                }
            }
        }
    };

    const checkFields = [
        { selector: '#cardNumber', expectedValue: billing.card, name: "银行卡号", digitsMode: true, sensitive: true },
        { selector: '#expiryDate', expectedValue: billing.expiry, name: "有效期", digitsMode: true, sensitive: true },
        { selector: '#cvv', expectedValue: billing.cvc, name: "安全码", digitsMode: true, sensitive: true },
        { selector: '#phone', expectedValue: localPhone10, name: "手机号", digitsMode: true, sensitive: true },
    ];

    await validateForm(page, checkFields);

    // 提交前最后扫一眼（滚动查看一下）
    if (Math.random() < 0.4) {
        await page.mouse.wheel(0, randomDelay(-80, 80));
        await page.waitForTimeout(randomDelay(500, 1000));
    }

    // 10. 提交创建账户
    console.log('[步骤] 点击 Agree & Create Account...');
    const agreeAccountBtn = page.getByRole('button', { name: 'Agree & Create Account' });
    try {
        await agreeAccountBtn.waitFor({ state: 'visible', timeout: 10000 });
        await page.waitForTimeout(randomDelay(1000, 2000));
        await agreeAccountBtn.click({ force: true });
        console.log('✅ 已提交创建账户');
    } catch (e) {
        console.warn(`⚠️ Agree & Create Account 按钮未找到: ${e.message}`);
    }
}

async function handleVerification(page, phoneData) {
    console.log('\n========== Phase 3: 短信验证 ==========');
    
    await page.waitForTimeout(5000);
    await solveSlider(page);
    await checkCriticalErrors(page);
    
    // 等待最终确认按钮
    const finalSubmitBtn = page.locator("button:has-text('Agree and Continue'), button:has-text('Agree & Continue')").first();
    console.log('[步骤] 等待最终确认按钮...');
    
    try {
        await finalSubmitBtn.waitFor({ state: 'visible', timeout: 90000 });
        console.log('✅ 找到最终确认按钮');
        
        await finalSubmitBtn.click({ force: true });
        console.log('✅ 已点击最终确认');
    } catch (e) {
        console.warn(`⚠️ 最终确认按钮: ${e.message}`);
    }
    
    // 点击 Agree & Create Account 后立即开始获取验证码（PayPal 发送短信需要时间）
    console.log('[步骤] 提交账户并获取验证码...');
    
    // 启动验证码获取任务
    const getCodePromise = (async () => {
        for (let i = 0; i < 30; i++) {
            try {
                const result = await smsCode.fetchCodeWithPhone({
                    phone: phoneData.phone,
                    apiKey: phoneData.sms_api_key || '',
                    apiUrl: phoneData.api_url || '',
                    type: 'paypal',
                    sessionId: `paypal-v6-${Date.now()}`,
                    maxRetries: 1,
                    interval: 5000
                });
                if (result && result.code) {
                    return result.code;
                }
            } catch (e) {}
            await page.waitForTimeout(2000);
        }
        return null;
    })();
    
    // 等待验证码输入框出现，同时等待验证码
    console.log('[步骤] 等待验证码输入框...');
    try {
        const codeField = page.locator('input[maxlength="6"], input[maxlength="4"], input[name="code"], input#otc_code').first();
        await codeField.waitFor({ state: 'visible', timeout: 60000 });
        console.log('✅ 验证码输入框已出现');
        
        // 等待验证码获取完成
        const code = await getCodePromise;
        
        if (code) {
            console.log(`✅ 获取到验证码: ${code}`);
            await humanFillInput(page, codeField, code, true);
            console.log('✅ 已填写验证码');
            
            // 点击验证
            await page.waitForTimeout(500);
            const verifyBtn = page.locator('button:has-text("Verify"), button:has-text("Confirm"), button:has-text("Submit")').first();
            if (await verifyBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
                await verifyBtn.click();
                console.log('✅ 已点击验证');
            }
        } else {
            console.warn('⚠️ 未获取到验证码');
        }
    } catch (e) {
        console.warn(`⚠️ 验证码输入框等待失败: ${e.message}`);
    }
    
    // 等待支付结果
    console.log('[步骤] 等待支付结果...');
    const TIMEOUT = 60000;
    const start = Date.now();
    
    while (Date.now() - start < TIMEOUT) {
        const url = page.url();
        
        if (url.includes('chatgpt.com')) {
            console.log('✅ 支付成功 - 已跳转到 ChatGPT');
            return { success: true, reason: 'redirected_to_chatgpt' };
        }
        
        if (url.includes('pay.openai.com') && url.includes('succeeded')) {
            console.log('✅ 支付成功 - Stripe 回调');
            return { success: true, reason: 'stripe_redirect_succeeded' };
        }
        
        // PayPal 支付成功 - 跳转到 chatgpt.com 或显示成功页面
        if (url.includes('www.paypal.com') && url.includes('checkout')) {
            const pageText = await page.textContent('body').catch(() => '');
            if (pageText.includes('You') && pageText.includes('paid') || pageText.includes('success') || pageText.includes('completed')) {
                console.log('✅ 支付成功 - PayPal 确认页面');
                return { success: true, reason: 'paypal_success_page' };
            }
        }
        
        // 检查页面是否显示支付成功
        try {
            const pageText = await page.textContent('body').catch(() => '');
            if (pageText.includes('Charles Powers') || (pageText.includes('enolahoppehbwz@outlook.com') && pageText.includes('paid'))) {
                console.log('✅ 支付成功 - 检测到用户信息');
                return { success: true, reason: 'paypal_success_user_info' };
            }
        } catch (e) {}
        
        if (url.includes('redirect_status=failed') || url.includes('redirect_status=canceled')) {
            console.log('❌ 支付失败');
            return { success: false, reason: 'redirect_failed' };
        }
        
        await page.waitForTimeout(1000);
    }
    
    return { success: false, reason: 'timeout' };
}

// ==================== 主函数 ====================

async function main() {
    console.log('============================================================');
    console.log('PayPal 支付流程测试 V6 - plus_gopay 流程版');
    console.log('============================================================');
    
    try {
        // 1. 获取数据库连接
        console.log('[DB] SQLite 数据库已连接');
        
        // 2. 获取账户信息
        const session = db.getPendingSession();
        
        if (!session) {
            throw new Error('没有待处理的 checkout session');
        }
        
        console.log('========== 获取到 Checkout Session ==========');
        console.log(`Email: ${session.email}`);
        console.log(`PayPal URL: ${session.paypal_url ? session.paypal_url.substring(0, 80) + '...' : 'N/A'}`);
        
        // 3. 获取手机号（使用 sms-code 模块）
        const phoneResult = await smsCode.fetchPayPalCode({
            sessionId: `paypal-v6-${Date.now()}`
        });
        
        if (!phoneResult || !phoneResult.phone) {
            throw new Error('没有可用的手机号');
        }
        
        const phoneData = {
            phone: phoneResult.phone,
            sms_api_key: phoneResult.api_key || '',
            api_url: phoneResult.api_url || ''
        };
        console.log(`📱 手机号: ${phoneData.phone}`);
        
        // 4. 获取信用卡信息（使用本项目模块）
        const cardData = creditCard.getCreditCardInfo({ useTest: false });
        const cardInfo = {
            number: cardData.cardNumber,
            expiry: `${cardData.expiryMonth}/${cardData.expiryYear}`,
            cvc: cardData.cvv,
            name: cardData.cardholderName,
            address: cardData.address,
            city: cardData.city,
            state: cardData.state,
            zip: cardData.zip
        };
        console.log(`💳 信用卡: ${cardInfo.number.substring(0, 8)}****`);
        
        // PayPal 邮箱使用 session 中的邮箱
        const paypalEmail = session.email;
        console.log(`📧 PayPal 邮箱: ${paypalEmail}`);
        
        // 5. 打开浏览器
        console.log('\n[初始化] 打开 BitBrowser（US 地区）...');
        const channel = await BrowserChannel.open({
            proxy: true,
            region: 'US',
            scope: 'paypal',
            startUrl: '',
            verifyProxy: false
        });
        
        const page = await channel.getPage();
        console.log(`✅ BitBrowser 已打开，窗口ID: ${channel.windowId}`);
        
        // 5.5 打开 Stripe 页面
        const paypalUrl = session.paypal_url;
        console.log('\n[步骤] 打开 Stripe Hosted Checkout...');
        await page.goto(paypalUrl, { waitUntil: 'domcontentloaded', timeout: 90000 });
        await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});
        
        // 6. 执行 Stripe Checkout
        await runStripeCheckout(page);
        
        // 7. 执行 PayPal 流程
        await runPayPalFlow(page, cardInfo, paypalEmail, phoneData);

        // 8. 处理验证
        await handleVerification(page, phoneData);

        // 9. 更新数据库状态为已完成
        db.updateSessionStatus(session.id, 'completed');

        console.log('\n============================================================');
        console.log('✅ 流程执行完成');
        console.log('============================================================');

    } catch (error) {
        console.error(`\n❌ 流程执行失败: ${error.message}`);
        throw error;
    } finally {
        // 不关闭连接池，让它复用
    }
}

main().catch((error) => {
    console.error(`\n❌ 致命错误: ${error.message}`);
    process.exit(1);
});
