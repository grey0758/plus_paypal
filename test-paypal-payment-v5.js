/**
 * PayPal 支付流程测试脚本 V5 - 基于完善代码重构
 * 
 * 整合所有模块：
 * - BrowserChannel (浏览器管理)
 * - 数据库模块 (手机号获取)
 * - 信用卡模块 (卡信息)
 * - SMS 验证码模块 (PayPal 手机验证码)
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { BrowserChannel } = require('./bitbrowser-module/browser-channel');
const db = require('./database-module');
const creditCard = require('./credit-card');
const smsCode = require('./sms-code');

// 调试目录
const DEBUG_DIR = path.join(__dirname, 'debug_paypal_payment_v5');
if (!fs.existsSync(DEBUG_DIR)) {
    fs.mkdirSync(DEBUG_DIR, { recursive: true });
}

// ==================== 工具函数 ====================

function randomDelay(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

// 核心拟人化输入函数
async function humanFillInput(page, locator, text, digitsMode = false, fastMode = false) {
    const digitsOnly = (s) => String(s || '').replace(/\D/g, '');

    if (digitsMode || fastMode) {
        // digitsMode/fastMode: 模拟密码管理器粘贴，瞬时填入
        let attempt = 0;
        while (attempt < 5) {
            attempt++;
            try {
                await locator.waitFor({ state: 'visible', timeout: 5000 });
            } catch (_) {
                return;
            }
            
            const box = await locator.boundingBox().catch(() => null);
            if (box) {
                await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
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
            
            // 触发 React onChange/onBlur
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
            
            if (compareOk) return;
            console.log(`⚠️ [校验] 第${attempt}次填写不一致，预期: "${text}"，实际: "${actualValue}"`);
        }
        return;
    }

    // 普通字段：保留人手节奏
    let attempt = 0;
    while (attempt < 3) {
        attempt++;
        try {
            await locator.waitFor({ state: 'visible', timeout: 5000 });
        } catch (_) {
            return;
        }
        
        const box = await locator.boundingBox().catch(() => null);
        if (box) {
            await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 20 });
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
            await page.waitForTimeout(randomDelay(80, 200));
        }
        await page.waitForTimeout(randomDelay(200, 400));

        const actualValue = await locator.inputValue().catch(() => null);
        if (actualValue !== null && actualValue === text) return;
        
        await locator.click();
        await page.waitForTimeout(randomDelay(100, 200));
        await page.keyboard.press('Control+A');
        await page.waitForTimeout(randomDelay(80, 150));
        await page.keyboard.press('Delete');
        await page.waitForTimeout(randomDelay(200, 400));
    }
}

// ==================== 数据库操作 ====================

async function getCheckoutSession() {
    const conn = await mysql.createConnection({
        host: process.env.DB_HOST || '103.73.161.157',
        port: Number(process.env.DB_PORT || 3306),
        user: process.env.DB_USER || 'plus_app',
        password: process.env.DB_PASSWORD || 'cwaQT9Zi2WkGHABtzrs5JuUMv1pb',
        database: process.env.DB_NAME || 'plus_papay'
    });
    
    try {
        const [rows] = await conn.query(`
            SELECT * FROM checkout_sessions 
            WHERE status = 'pending' 
            ORDER BY created_at DESC 
            LIMIT 1
        `);
        
        if (rows.length > 0) {
            console.log('========== 获取到 Checkout Session ==========');
            console.log(`Email: ${rows[0].email}`);
            console.log(`PayPal URL: ${rows[0].paypal_url ? rows[0].paypal_url.substring(0, 80) + '...' : 'null'}`);
            return rows[0];
        }
        return null;
    } finally {
        await conn.end();
    }
}

// ==================== 调试工具 ====================

async function saveDebugInfo(page, prefix, info = {}) {
    const timestamp = Date.now();
    const dir = path.join(DEBUG_DIR, prefix);
    
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
    
    try {
        if (page && !page.isClosed()) {
            const screenshotPath = path.join(dir, `${prefix}_${timestamp}.png`);
            await page.screenshot({ path: screenshotPath, fullPage: true }).catch(e => {
                console.warn(`⚠️ 截图失败: ${e.message}`);
            });
        }
    } catch (e) {}
    
    try {
        const infoPath = path.join(dir, `${prefix}_${timestamp}.json`);
        const pageInfo = {
            timestamp: new Date().toISOString(),
            url: page ? page.url() : 'N/A',
            title: page ? await page.title().catch(() => 'N/A') : 'N/A',
            ...info
        };
        fs.writeFileSync(infoPath, JSON.stringify(pageInfo, null, 2), 'utf-8');
    } catch (e) {}
}

// ==================== Stripe Hosted Checkout 流程 ====================

async function runStripeCheckout(page, cardInfo, phoneData) {
    console.log('\n========== Phase 1: Stripe Hosted Checkout ==========');
    
    // 1. 选择 PayPal 支付方式
    console.log('[步骤] 选择 PayPal 支付方式...');
    try {
        const paypalEl = page.locator('[data-testid="paypal-accordion-item"]').first();
        await paypalEl.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
        if (await paypalEl.isVisible({ timeout: 3000 }).catch(() => false)) {
            await paypalEl.click({ force: true });
            console.log('✅ 已选择 PayPal');
            // 等待 PayPal 选项展开（关键：需要等待地址表单渲染）
            await page.waitForTimeout(randomDelay(2000, 3000));
        }
    } catch (e) {
        console.warn(`⚠️ PayPal 选择失败: ${e.message}`);
    }
    
    // 2. 填写账单地址（需要等待元素出现）
    console.log('[步骤] 填写账单地址...');
    
    // 等待地址表单区域出现
    await page.waitForTimeout(randomDelay(1000, 2000));
    
    // 国家选择
    console.log('[步骤] 选择国家...');
    try {
        const countrySelectors = [
            'select[id="billingCountry"]',
            'select[name="billingCountry"]',
            'select[id="country"]',
            'select[name="country"]'
        ];
        
        for (const sel of countrySelectors) {
            const el = page.locator(sel).first();
            try {
                await el.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
                if (await el.isVisible({ timeout: 1000 }).catch(() => false)) {
                    await el.selectOption('US');
                    console.log('✅ 已选择国家: US');
                    await page.waitForTimeout(randomDelay(300, 500));
                    break;
                }
            } catch (e) {}
        }
    } catch (e) {
        console.warn(`⚠️ 国家选择失败: ${e.message}`);
    }
    
    // 等待地址字段渲染
    await page.waitForTimeout(randomDelay(500, 1000));
    
    // 地址行1
    console.log('[步骤] 填写地址行1...');
    const addressSelectors = [
        'input[id="billingAddressLine1"]',
        'input[name="billingAddressLine1"]',
        'input[id="addressLine1"]',
        'input[placeholder*="address" i]'
    ];
    
    for (const sel of addressSelectors) {
        const el = page.locator(sel).first();
        try {
            await el.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
            if (await el.isVisible({ timeout: 1000 }).catch(() => false)) {
                await humanFillInput(page, el, cardInfo.address, false, true);
                console.log(`✅ 已填写地址 (${sel})`);
                await page.waitForTimeout(randomDelay(300, 500));
                break;
            }
        } catch (e) {
            console.warn(`⚠️ 地址选择器 ${sel} 失败`);
        }
    }
    
    // 城市
    console.log('[步骤] 填写城市...');
    const citySelectors = [
        'input[id="billingLocality"]',
        'input[name="billingLocality"]',
        'input[id="city"]',
        'input[name="city"]'
    ];
    
    for (const sel of citySelectors) {
        const el = page.locator(sel).first();
        try {
            await el.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
            if (await el.isVisible({ timeout: 1000 }).catch(() => false)) {
                await humanFillInput(page, el, cardInfo.city, false, true);
                console.log(`✅ 已填写城市 (${sel})`);
                await page.waitForTimeout(randomDelay(300, 500));
                break;
            }
        } catch (e) {
            console.warn(`⚠️ 城市选择器 ${sel} 失败`);
        }
    }
    
    // 邮编
    console.log('[步骤] 填写邮编...');
    const zipSelectors = [
        'input[id="billingPostalCode"]',
        'input[name="billingPostalCode"]',
        'input[id="postalCode"]',
        'input[name="postalCode"]'
    ];
    
    for (const sel of zipSelectors) {
        const el = page.locator(sel).first();
        try {
            await el.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
            if (await el.isVisible({ timeout: 1000 }).catch(() => false)) {
                await humanFillInput(page, el, cardInfo.zip, true, true);
                console.log(`✅ 已填写邮编 (${sel})`);
                await page.waitForTimeout(randomDelay(300, 500));
                break;
            }
        } catch (e) {
            console.warn(`⚠️ 邮编选择器 ${sel} 失败`);
        }
    }
    
    // 3. 勾选协议
    console.log('[步骤] 勾选协议...');
    const termSelectors = [
        '#termsOfServiceConsentCheckbox',
        'label:has-text("Agree to")',
        'label:has-text("terms")',
        '[class*="CheckboxItem"]:has-text("Agree")',
        'input[type="checkbox"]'
    ];
    
    for (const sel of termSelectors) {
        try {
            const el = page.locator(sel).first();
            if (!(await el.isVisible({ timeout: 2000 }).catch(() => false))) continue;
            
            const alreadyChecked = await el.evaluate((node) => {
                const inp = node.querySelector('input[type="checkbox"]') || node;
                return inp.checked;
            }).catch(() => false);
            
            if (alreadyChecked) {
                console.log('ℹ️ 协议已勾选');
                break;
            }
            
            await el.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
            await page.waitForTimeout(randomDelay(200, 400));
            await el.click({ force: true });
            console.log(`✅ 已勾选协议 (${sel})`);
            await page.waitForTimeout(randomDelay(300, 600));
            break;
        } catch (e) {}
    }
    
    // 4. 点击提交按钮
    console.log('[步骤] 点击提交按钮...');
    await page.waitForTimeout(randomDelay(1000, 2000));
    
    try {
        const button = page.locator(
            'button[type="submit"][data-testid="hosted-payment-submit-button"], button.SubmitButton, button[type="submit"]'
        ).first();
        
        await button.waitFor({ state: 'visible', timeout: 10000 });
        
        // 拟人化鼠标移动
        const box = await button.boundingBox();
        if (box) {
            // 视线先移到按钮上方区域
            await page.mouse.move(box.x + randomDelay(-60, box.width + 60), box.y - randomDelay(60, 140), { steps: randomDelay(25, 40) });
            await page.waitForTimeout(randomDelay(600, 1400));
            
            // 鼠标滑向按钮
            await page.mouse.move(box.x - randomDelay(10, 50), box.y + randomDelay(5, box.height - 5), { steps: randomDelay(15, 25) });
            await page.waitForTimeout(randomDelay(200, 500));
            
            // 最终定位
            await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: randomDelay(10, 18) });
            await page.waitForTimeout(randomDelay(400, 1000));
        }
        
        await button.click({ force: true });
        console.log('✅ 已点击提交按钮');
    } catch (e) {
        console.warn(`⚠️ 提交按钮失败: ${e.message}`);
        // 兜底：直接点击
        try {
            await page.locator('button[type="submit"]').first().click({ force: true });
            console.log('✅ 兜底点击提交按钮');
        } catch (e2) {}
    }
    
    await saveDebugInfo(page, 'stripe_submitted', { step: 'submitted' });
    
    // 5. 等待跳转到 PayPal
    console.log('[步骤] 等待跳转到 PayPal...');
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
        const url = page.url();
        if (url.includes('paypal.com')) {
            console.log('✅ 已跳转到 PayPal');
            return true;
        }
        await page.waitForTimeout(randomDelay(500, 1000));
    }
    
    console.warn('⚠️ 30秒内未检测到 PayPal 跳转');
    return false;
}

// ==================== PayPal 账户创建流程 ====================

async function runPayPalFlow(page, cardInfo, paypalEmail, phoneData) {
    console.log('\n========== Phase 2: PayPal 账户创建 ==========');
    
    await page.waitForLoadState('domcontentloaded', { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(randomDelay(2000, 4000));
    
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
        await page.waitForTimeout(randomDelay(2000, 4000));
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
    
    // 3. 等待并填写邮箱
    console.log('[步骤] 填写 PayPal 邮箱...');
    console.log(`📧 邮箱: ${paypalEmail}`);
    console.log(`📍 当前 URL: ${page.url()}`);
    
    // 使用 plus_gopay 的选择器策略
    const emailSelector = '#login_email, input[id="login_email"], input[type="email"][name="email"], input[autocomplete="email"], #email';
    
    // 等待邮箱输入框出现（最多 20s）
    console.log('⏳ 等待邮箱输入框...');
    try {
        await page.waitForSelector(emailSelector, { state: 'visible', timeout: 20000 });
    } catch (_) {
        console.warn('⚠️ 20秒内未找到邮箱输入框');
    }
    await page.waitForTimeout(randomDelay(500, 1000));
    
    // 使用 humanFillInput 函数填写
    const emailField = page.locator(emailSelector).first();
    await humanFillInput(page, emailField, paypalEmail, false, true); // fastMode=true
    await page.waitForTimeout(randomDelay(500, 1200));
    
    // 验证填写结果
    const emailFilled = await emailField.inputValue().catch(() => '');
    console.log(`📝 邮箱填写结果: "${emailFilled}"`);
    await saveDebugInfo(page, 'paypal_email_filled', { email: paypalEmail, filled: emailFilled });
    
    // 4. 点击 Continue / Next
    console.log('[步骤] 点击继续...');
    
    // 等待页面稳定
    await page.waitForTimeout(randomDelay(2000, 3000));
    
    const continuePatterns = [
        'Continue to Payment',
        'Continue',
        'Next',
        'Get Started',
        'Set Up Account',
        'Sign Up',
        'Create Account'
    ];
    
    let continueBtn = null;
    let continueFound = false;
    
    for (let attempt = 0; attempt < 5 && !continueFound; attempt++) {
        for (const name of continuePatterns) {
            try {
                const btnByRole = page.getByRole('button', { name: new RegExp(`^${name}$`, 'i') });
                if (await btnByRole.isVisible({ timeout: 2000 }).catch(() => false)) {
                    continueBtn = btnByRole;
                    continueFound = true;
                    console.log(`✅ 找到继续按钮: ${name}`);
                    break;
                }
            } catch (e) {}
            
            // 尝试部分匹配
            try {
                const btn = page.locator(`button:has-text("${name}")`).first();
                if (await btn.isVisible({ timeout: 2000 }).catch(() => false)) {
                    continueBtn = btn;
                    continueFound = true;
                    console.log(`✅ 找到继续按钮(部分匹配): ${name}`);
                    break;
                }
            } catch (e) {}
        }
        
        if (!continueFound) {
            console.log(`⏳ 继续按钮未找到，等待重试... (${attempt + 1}/5)`);
            await page.waitForTimeout(randomDelay(2000, 3000));
        }
    }
    
    if (!continueBtn) {
        // 尝试任意 submit 按钮
        try {
            continueBtn = page.locator('button[type="submit"]').first();
            if (await continueBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
                console.log('✅ 使用备用 submit 按钮');
                continueFound = true;
            }
        } catch (e) {}
    }
    
    if (continueFound && continueBtn) {
        await page.waitForTimeout(randomDelay(1000, 1500));
        await continueBtn.click({ force: true });
        console.log('✅ 已点击继续按钮');
    } else {
        console.warn('⚠️ 未找到继续按钮');
    }
    
    await saveDebugInfo(page, 'paypal_clicked_continue', { step: 'continue_clicked' });
    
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
        await page.waitForTimeout(800);
    }
    
    if (!cardReady) {
        try {
            await cardLocator.waitFor({ state: 'visible', timeout: 5000 });
            cardReady = true;
        } catch (_) {}
    }
    
    if (!cardReady) {
        throw new Error('PayPal 支付表单未渲染');
    }
    
    console.log('✅ 支付表单已渲染');
    
    // 6. 填写银行卡信息
    console.log('[步骤] 填写银行卡信息...');
    await page.waitForTimeout(randomDelay(1000, 2000));
    
    const [firstName, lastName] = cardInfo.cardholderName.split(' ');
    
    // 随机顺序填写
    const paypalFieldOrder = Math.random() > 0.5 ? 'card_first' : 'name_first';
    
    if (paypalFieldOrder === 'card_first') {
        // 卡号
        await humanFillInput(page, page.locator('#cardNumber'), cardInfo.cardNumber, true, true);
        await page.waitForTimeout(randomDelay(200, 500));
        
        // 有效期 + CVV
        await page.keyboard.press('Tab');
        await page.waitForTimeout(randomDelay(120, 280));
        await page.keyboard.type(cardInfo.expiryMonth + '/' + cardInfo.expiryYear, { delay: randomDelay(20, 50) });
        await page.waitForTimeout(randomDelay(150, 350));
        await page.keyboard.press('Tab');
        await page.waitForTimeout(randomDelay(120, 250));
        await page.keyboard.type(cardInfo.cvv, { delay: randomDelay(20, 50) });
        await page.waitForTimeout(randomDelay(200, 500));
        
        // 姓名
        await humanFillInput(page, page.locator('#firstName'), firstName || '', false, true);
        await page.waitForTimeout(randomDelay(180, 400));
        await humanFillInput(page, page.locator('#lastName'), lastName || '', false, true);
    } else {
        // 姓名
        await humanFillInput(page, page.locator('#firstName'), firstName || '', false, true);
        await page.waitForTimeout(randomDelay(180, 400));
        await humanFillInput(page, page.locator('#lastName'), lastName || '', false, true);
        await page.waitForTimeout(randomDelay(200, 500));
        
        // 卡号
        await humanFillInput(page, page.locator('#cardNumber'), cardInfo.cardNumber, true, true);
        await page.waitForTimeout(randomDelay(200, 500));
        
        // 有效期 + CVV
        await page.keyboard.press('Tab');
        await page.waitForTimeout(randomDelay(120, 280));
        await page.keyboard.type(cardInfo.expiryMonth + '/' + cardInfo.expiryYear, { delay: randomDelay(20, 50) });
        await page.waitForTimeout(randomDelay(150, 350));
        await page.keyboard.press('Tab');
        await page.waitForTimeout(randomDelay(120, 250));
        await page.keyboard.type(cardInfo.cvv, { delay: randomDelay(20, 50) });
    }
    
    console.log('✅ 银行卡信息已填写');
    await saveDebugInfo(page, 'paypal_card_filled', { step: 'card_filled' });
    
    // 7. 填写手机号
    console.log('[步骤] 填写手机号...');
    if (phoneData) {
        // 提取纯数字并只保留最后10位
        const digitsOnly = phoneData.phone.replace(/\D/g, '');
        // 只取最后10位数字（去掉 +1 前缀或其他国家代码）
        const localPhone10 = digitsOnly.slice(-10);
        
        console.log(`📱 原始手机号: ${phoneData.phone}`);
        console.log(`📱 处理后手机号: ${localPhone10}`);
        
        try {
            const phoneField = page.locator('#phone');
            
            // 等待字段出现
            await phoneField.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
            
            if (await phoneField.isVisible({ timeout: 2000 }).catch(() => false)) {
                // 清空字段
                await phoneField.click().catch(() => {});
                await page.keyboard.press('Control+A').catch(() => {});
                await page.keyboard.press('Delete').catch(() => {});
                await page.waitForTimeout(200);
                
                // 直接填入10位数字
                await phoneField.fill(localPhone10);
                await page.waitForTimeout(300);
                
                // 触发事件
                await phoneField.evaluate((el) => {
                    el.dispatchEvent(new Event('input', { bubbles: true }));
                    el.dispatchEvent(new Event('change', { bubbles: true }));
                }).catch(() => {});
                
                console.log(`✅ 已填写手机号: ${localPhone10}`);
            }
        } catch (e) {
            console.warn(`⚠️ 手机号填写失败: ${e.message}`);
        }
    }
    
    // 8. 填写地址（带下拉处理）
    console.log('[步骤] 填写地址...');
    
    // 地址行1
    const billingLine1 = page.locator('#billingLine1');
    if (await billingLine1.isVisible({ timeout: 5000 }).catch(() => false)) {
        await humanFillInput(page, billingLine1, cardInfo.address, false, true);
        await page.waitForTimeout(randomDelay(700, 1300));
        
        // 处理地址联想
        const addrOption = page.locator('[class*="suggestion"], [class*="autocomplete"] li, .AddressAutocomplete-option').first();
        if (await addrOption.isVisible({ timeout: 2000 }).catch(() => false)) {
            const optionText = await addrOption.textContent().catch(() => '') || '';
            // 检查是否是美国地址
            const isUSAddress = !/JP|Japan|東京|大阪|京都|名古屋|北海道|Osaka|Tokyo|Kyoto|Sapporo/i.test(optionText);
            if (isUSAddress) {
                await page.keyboard.press('ArrowDown');
                await page.waitForTimeout(randomDelay(150, 300));
                await page.keyboard.press('Enter');
                console.log('✅ 地址联想已选择');
            } else {
                console.log('⚠️ 检测到非美国地址，忽略联想...');
                await page.keyboard.press('Escape');
                await page.waitForTimeout(randomDelay(300, 500));
            }
        } else {
            await page.keyboard.press('Tab');
        }
        await page.waitForTimeout(randomDelay(300, 700));
    }
    
    // 显式等待 City/State/ZIP 渲染（最多 8 秒）
    try {
        await page.locator('#billingPostalCode, #billingCity, #billingState').first().waitFor({ state: 'visible', timeout: 8000 });
    } catch (_) {
        console.warn('⚠️ City/State/ZIP 8秒内未渲染');
    }
    
    // 兜底填充函数
    const fillUntilSet = async (locators, value, label) => {
        for (const sel of locators) {
            const loc = page.locator(sel).first();
            try {
                await loc.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
                if (await loc.isVisible({ timeout: 2000 }).catch(() => false)) {
                    const cur = await loc.inputValue().catch(() => '');
                    if (cur && cur.trim() === String(value).trim()) {
                        console.log(`⏩ ${label} 已为目标值: ${cur.trim()}`);
                        return true;
                    }
                    await loc.click({ clickCount: 3 }).catch(() => {});
                    await loc.fill('').catch(() => {});
                    await loc.fill(String(value));
                    await loc.evaluate((node) => {
                        node.dispatchEvent(new Event('input', { bubbles: true }));
                        node.dispatchEvent(new Event('change', { bubbles: true }));
                    }).catch(() => {});
                    console.log(`✅ 已填写 ${label}: ${value}`);
                    return true;
                }
            } catch (e) {}
        }
        console.warn(`⚠️ ${label} 未找到可见输入框`);
        return false;
    };
    
    // 填写城市
    await fillUntilSet(['#billingCity', '#city', 'input[name="city"]'], cardInfo.city, '城市');
    
    // 填写邮编
    await fillUntilSet(['#billingPostalCode', '#postalCode', '#zipCode', 'input[name="postalCode"]'], cardInfo.zip, '邮编');
    
    // 填写 State
    const stateLoc = page.locator('#billingState, #state, select[name="state"]').first();
    if (await stateLoc.isVisible({ timeout: 2000 }).catch(() => false)) {
        try {
            await stateLoc.selectOption({ value: cardInfo.state }).catch(async () => {
                await stateLoc.selectOption({ label: cardInfo.state }).catch(() => {});
            });
            console.log(`✅ 已选择 State: ${cardInfo.state}`);
        } catch (e) {
            console.warn(`⚠️ State 选择失败: ${e.message}`);
        }
    }
    
    console.log('✅ 地址信息已填写');
    
    await saveDebugInfo(page, 'paypal_address_filled', { step: 'address_filled' });
    
    // 9. 填写密码（PayPal 注册需要密码）
    console.log('[步骤] 填写密码...');
    try {
        const passwordField = page.locator('#password, input[data-testid="lazy-password-input"]').first();
        if (await passwordField.isVisible({ timeout: 3000 }).catch(() => false)) {
            // 生成一个随机密码（8-20位，至少1个数字或符号）
            const randomPwd = 'Pass' + Math.random().toString(36).substring(2, 10) + '1!';
            await passwordField.fill(randomPwd);
            await page.waitForTimeout(300);
            console.log(`✅ 已填写密码`);
        }
    } catch (e) {
        console.warn(`⚠️ 密码填写失败: ${e.message}`);
    }
    
    // 10. 点击 Agree & Create Account
    console.log('[步骤] 点击 Agree & Create Account...');
    try {
        const agreeBtn = page.getByRole('button', { name: 'Agree & Create Account' });
        await agreeBtn.waitFor({ state: 'visible', timeout: 10000 });
        await page.waitForTimeout(randomDelay(1000, 2000));
        await agreeBtn.click({ force: true });
        console.log('✅ 已点击创建账户协议');
    } catch (e) {
        console.warn(`⚠️ Agree & Create Account 按钮失败: ${e.message}`);
        // 兜底
        try {
            const btn = page.locator("button:has-text('Agree')").first();
            await btn.click({ force: true });
            console.log('✅ 兜底点击 Agree');
        } catch (e2) {}
    }
    
    await page.waitForTimeout(randomDelay(3000, 5000));
    await saveDebugInfo(page, 'paypal_agreed', { step: 'agreed' });
    
    return true;
}

// ==================== 验证码处理 ====================

async function handleVerification(page, phoneData) {
    console.log('\n========== Phase 3: 短信验证 ==========');
    
    await page.waitForTimeout(5000);
    
    // 检测是否需要验证码
    const isSmsPage = await page.locator("input#otc_code, input[name='otc_code'], #password").first().isVisible().catch(() => false);
    
    if (!isSmsPage) {
        console.log('ℹ️ 未触发短信验证');
        return false;
    }
    
    console.log('📨 已进入短信验证页面');
    
    if (!phoneData) {
        throw new Error('需要短信验证但没有手机号');
    }
    
    // 获取验证码
    const apiKey = phoneData.sms_api_key || phoneData.api_key || '';
    const apiUrl = phoneData.api_url || '';
    
    let code = null;
    for (let i = 0; i < 10; i++) {
        try {
            code = await smsCode.getCodeFromApi(apiUrl, apiKey, phoneData.phone, 30, 5000);
            if (code) break;
        } catch (e) {}
        await page.waitForTimeout(3000);
    }
    
    if (!code) {
        throw new Error('手机号短信验证异常：长时间未收到验证码');
    }
    
    console.log(`✅ 获取到验证码: ${code}`);
    
    // 输入验证码
    console.log('[步骤] 输入验证码...');
    try {
        const codeInput = page.locator("input#otc_code, input[name='otc_code']").first();
        if (await codeInput.isVisible({ timeout: 3000 }).catch(() => false)) {
            await codeInput.fill(code);
        } else {
            await page.keyboard.type(code, { delay: 100 });
        }
        console.log('✅ 验证码已输入');
    } catch (e) {
        console.warn(`⚠️ 验证码输入失败: ${e.message}`);
        await page.keyboard.type(code, { delay: 100 });
    }
    
    await page.waitForTimeout(3000);
    return true;
}

// ==================== 最终确认和支付检测 ====================

async function handleFinalConfirm(page) {
    console.log('\n========== Phase 4: 最终确认 ==========');
    
    await page.waitForTimeout(5000);
    await page.waitForLoadState('networkidle').catch(() => {});
    
    // 查找最终确认按钮
    const finalBtn = page.locator("button:has-text('Agree and Continue'), button:has-text('Agree & Continue')").first();
    
    try {
        await finalBtn.waitFor({ state: 'visible', timeout: 90000 });
        console.log('[步骤] 点击最终确认按钮...');
        await finalBtn.click({ force: true });
        console.log('✅ 已点击最终确认');
    } catch (e) {
        console.warn(`⚠️ 最终确认按钮超时: ${e.message}`);
        // 兜底：查找任意确认按钮
        try {
            const btn = page.locator("button:has-text('Continue'), button:has-text('Pay Now')").first();
            if (await btn.isVisible({ timeout: 2000 }).catch(() => false)) {
                await btn.click({ force: true });
                console.log('✅ 兜底点击确认按钮');
            }
        } catch (e2) {}
    }
    
    await page.waitForTimeout(2000);
    await saveDebugInfo(page, 'paypal_final_confirm', { step: 'final_confirm' });
}

// ==================== 支付结果检测 ====================

async function checkPaymentResult(page) {
    console.log('\n========== 检测支付结果 ==========');
    
    const TIMEOUT = 60000;
    const start = Date.now();
    
    while (Date.now() - start < TIMEOUT) {
        if (page.isClosed()) {
            return { success: false, reason: 'page_closed' };
        }
        
        const url = page.url();
        
        // 成功标志
        if (url.includes('chatgpt.com')) {
            return { success: true, reason: 'redirected_to_chatgpt', url };
        }
        
        // Stripe 回调
        try {
            const hash = url.split('#')[1] || '';
            const params = new URLSearchParams(url.split('?')[1] || '');
            const redirectStatus = params.get('redirect_status') || new URLSearchParams(hash).get('redirect_status');
            
            if (url.includes('pay.openai.com') && redirectStatus === 'succeeded') {
                return { success: true, reason: 'stripe_redirect_succeeded', url };
            }
            
            if (redirectStatus === 'failed' || redirectStatus === 'canceled') {
                return { success: false, reason: `stripe_redirect_${redirectStatus}`, url };
            }
        } catch (_) {}
        
        // PayPal 风控
        if (url.includes('paypal.com/checkoutweb/genericError')
            || url.includes('paypal.com/myaccount/transfer/homepage')
            || url.includes('paypal.com/restricted')) {
            return { success: false, reason: 'paypal_blocked', url };
        }
        
        await page.waitForTimeout(500);
    }
    
    return { success: null, reason: 'timeout', url: page.url() };
}

// ==================== 主函数 ====================

async function main() {
    console.log('='.repeat(60));
    console.log('PayPal 支付流程测试 V5 - 完善版');
    console.log('='.repeat(60));
    
    // 1. 获取 Checkout Session
    const session = await getCheckoutSession();
    
    if (!session || !session.paypal_url) {
        console.error('❌ 没有找到有效的 Checkout Session');
        process.exit(1);
    }
    
    const paypalUrl = session.paypal_url;
    
    // 2. 获取信用卡信息
    const cardInfo = creditCard.getCreditCardInfo();
    console.log(`💳 信用卡: ${cardInfo.cardNumber.substring(0, 8)}****`);
    
    // 3. 生成 PayPal 邮箱
    const randomPrefix = Math.random().toString(36).substring(2, 12);
    const paypalEmail = `${randomPrefix}@hotmail.com`;
    console.log(`📧 PayPal 邮箱: ${paypalEmail}`);
    
    // 4. 获取手机号
    let phoneData = null;
    try {
        phoneData = await db.getAvailablePayPalPhone('US');
        if (phoneData) {
            console.log(`📱 手机号: ${phoneData.phone}`);
            await db.lockPayPalPhone(phoneData.phone, `paypal-${Date.now()}`);
        }
    } catch (e) {
        console.warn(`⚠️ 获取手机号失败: ${e.message}`);
    }
    
    // 5. 打开浏览器
    console.log('\n[初始化] 打开 BitBrowser（US 地区）...');
    
    let channel = null;
    try {
        channel = await BrowserChannel.open({
            proxy: true,
            region: 'US',
            scope: 'paypal',
            startUrl: '',
            verifyProxy: false
        });
        
        const page = await channel.getPage();
        console.log(`✅ BitBrowser 已打开，窗口ID: ${channel.windowId}`);
        
        // 6. 打开 Stripe 页面
        console.log('\n[步骤] 打开 Stripe Hosted Checkout...');
        await page.goto(paypalUrl, { waitUntil: 'domcontentloaded', timeout: 90000 });
        await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});
        await saveDebugInfo(page, 'stripe_page', { step: 'page_loaded' });
        
        // 7. 运行 Stripe 流程
        const stripeSuccess = await runStripeCheckout(page, cardInfo, phoneData);
        
        if (!stripeSuccess) {
            console.warn('⚠️ Stripe 流程未完成');
        }
        
        // 8. 等待跳转到 PayPal
        console.log('[步骤] 等待跳转到 PayPal...');
        const redirectDeadline = Date.now() + 30000;
        let redirected = false;
        
        while (Date.now() < redirectDeadline) {
            const url = page.url();
            if (url.includes('paypal.com')) {
                redirected = true;
                break;
            }
            await page.waitForTimeout(500);
        }
        
        if (!redirected) {
            throw new Error('未跳转到 PayPal');
        }
        
        await saveDebugInfo(page, 'paypal_page', { step: 'paypal_loaded' });
        
        // 9. 运行 PayPal 流程
        await runPayPalFlow(page, cardInfo, paypalEmail, phoneData);
        
        // 10. 处理验证码
        await handleVerification(page, phoneData);
        
        // 11. 最终确认
        await handleFinalConfirm(page);
        
        // 12. 检测支付结果
        const result = await checkPaymentResult(page);
        
        console.log('\n========== 测试完成 ==========');
        console.log(`支付结果: ${result.success ? '✅ 成功' : result.success === false ? '❌ 失败' : '⏳ 未知'}`);
        console.log(`原因: ${result.reason}`);
        console.log(`URL: ${result.url}`);
        
        await saveDebugInfo(page, 'final_result', { result });
        
        console.log('\n💡 浏览器保持打开，请查看最终状态');
        await new Promise(() => {});
        
        return result;
        
    } catch (error) {
        console.error('\n❌ 流程执行失败:', error.message);
        
        if (channel && channel.page) {
            await saveDebugInfo(channel.page, 'error_final', { error: error.message });
        }
        
        throw error;
    }
}

// 运行
main().catch(error => {
    console.error('Fatal error:', error);
    process.exit(1);
});
