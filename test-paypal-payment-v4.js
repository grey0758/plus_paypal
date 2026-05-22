/**
 * PayPal 支付流程测试脚本 V4 - 完整版
 * 
 * 整合所有模块：
 * - BrowserChannel (浏览器管理)
 * - 数据库模块 (手机号获取)
 * - 信用卡模块 (卡信息)
 * - SMS 验证码模块 (PayPal 手机验证码)
 * - 自动检测支付成功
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
const DEBUG_DIR = path.join(__dirname, 'debug_paypal_payment_v4');
if (!fs.existsSync(DEBUG_DIR)) {
    fs.mkdirSync(DEBUG_DIR, { recursive: true });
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
    
    // 保存截图（使用 try-catch 确保不会因为截图失败而中断）
    try {
        if (page && !page.isClosed()) {
            const screenshotPath = path.join(dir, `${prefix}_${timestamp}.png`);
            await page.screenshot({ path: screenshotPath, fullPage: true }).catch(e => {
                console.warn(`⚠️ 截图失败: ${e.message}`);
            });
            console.log(`📸 截图: ${path.basename(screenshotPath)}`);
        }
    } catch (e) {
        console.warn(`⚠️ 截图保存失败: ${e.message}`);
    }
    
    // 保存 JSON 信息
    try {
        const infoPath = path.join(dir, `${prefix}_${timestamp}.json`);
        const pageInfo = {
            timestamp: new Date().toISOString(),
            url: page ? page.url() : 'N/A',
            title: page ? await page.title().catch(() => 'N/A') : 'N/A',
            ...info
        };
        fs.writeFileSync(infoPath, JSON.stringify(pageInfo, null, 2), 'utf-8');
    } catch (e) {
        console.warn(`⚠️ JSON 保存失败: ${e.message}`);
    }
}

// ==================== 人类化操作 ====================

function randomDelay(min = 500, max = 1500) {
    return new Promise(r => setTimeout(r, Math.random() * (max - min) + min));
}

// ==================== iframe 操作 ====================

async function waitForFrame(page, timeout = 30000) {
    const deadline = Date.now() + timeout;
    
    while (Date.now() < deadline) {
        const frames = page.frames();
        
        // 查找 PayPal 信用卡 iframe
        for (const frame of frames) {
            const url = frame.url() || '';
            if (url.includes('paypal.com') || url.includes('checkout')) {
                console.log(`✅ 找到 iframe: ${url.substring(0, 80)}...`);
                return frame;
            }
        }
        
        await page.waitForTimeout(500);
    }
    
    return null;
}

async function getCardFrame(page) {
    // 尝试获取信用卡 iframe
    try {
        const frame = await page.waitForFrame(f => {
            const url = f.url() || '';
            return url.includes('checkout') || url.includes('card');
        }, { timeout: 30000 });
        
        console.log(`✅ 获取到信用卡 iframe: ${frame.url().substring(0, 60)}...`);
        return frame;
    } catch (e) {
        console.warn(`⚠️ 未找到信用卡 iframe: ${e.message}`);
        return null;
    }
}

// ==================== PayPal 验证码处理 ====================

async function waitForPhoneVerification(page, maxWait = 120) {
    console.log('\n[验证码] 等待手机验证页面...');
    
    while (maxWait > 0) {
        const url = page.url();
        
        // 检测是否需要手机验证
        const bodyText = await page.evaluate(() => document.body.innerText).catch(() => '');
        
        if (bodyText.includes('one-time code') || 
            bodyText.includes('verification code') ||
            bodyText.includes('confirm your identity') ||
            bodyText.includes('phone number')) {
            console.log('✅ 检测到手机验证页面');
            return true;
        }
        
        // 检测是否成功
        if (bodyText.includes('Thank you') || 
            bodyText.includes('success') ||
            bodyText.includes('confirmed')) {
            console.log('✅ 检测到成功页面');
            return 'success';
        }
        
        await page.waitForTimeout(1000);
        maxWait--;
        
        if (maxWait % 10 === 0) {
            console.log(`⏳ 等待验证码页面... (${maxWait}s)`);
        }
    }
    
    return false;
}

async function getPayPalVerificationCode(phone, apiKey, apiUrl) {
    console.log(`\n[验证码] 从手机号 ${phone} 获取验证码...`);
    
    try {
        // 使用 sms-code 模块获取验证码
        const result = await smsCode.getCodeFromApi(apiUrl, apiKey, phone, 40, 5000);
        
        if (result) {
            console.log(`✅ 获取到验证码: ${result}`);
            return result;
        }
    } catch (e) {
        console.warn(`⚠️ API 获取失败: ${e.message}`);
    }
    
    return null;
}

async function submitVerificationCode(page, code) {
    console.log(`\n[验证码] 提交验证码: ${code}`);
    
    // 查找验证码输入框
    const codeInput = page.locator('input[type="tel"], input[autocomplete="tel-one-time-code"], input[name="code"]').first();
    
    try {
        if (await codeInput.isVisible({ timeout: 3000 })) {
            await codeInput.fill(code);
            await randomDelay(300, 600);
            
            // 点击提交按钮
            const submitBtn = page.locator('button[type="submit"], button:has-text("Verify"), button:has-text("Confirm")').first();
            if (await submitBtn.isVisible({ timeout: 2000 })) {
                await submitBtn.click({ force: true });
                console.log('✅ 已提交验证码');
                return true;
            }
        }
    } catch (e) {
        console.warn(`⚠️ 提交验证码失败: ${e.message}`);
    }
    
    return false;
}

// ==================== 支付成功检测 ====================

async function checkPaymentSuccess(page) {
    const url = page.url();
    const bodyText = await page.evaluate(() => document.body.innerText).catch(() => '');
    
    // 检查 URL
    if (url.includes('success') || url.includes('confirmed') || url.includes('thank-you')) {
        return { success: true, reason: 'URL indicates success' };
    }
    
    // 检查页面内容
    const successPatterns = [
        'Thank you for your purchase',
        'Payment successful',
        'Order confirmed',
        'Subscription activated',
        'Welcome to ChatGPT',
        'Your payment is complete',
        'Successfully subscribed'
    ];
    
    for (const pattern of successPatterns) {
        if (bodyText.includes(pattern)) {
            return { success: true, reason: `Page contains: ${pattern}` };
        }
    }
    
    // 检查错误
    const errorPatterns = [
        'payment declined',
        'card declined',
        'unable to process',
        'invalid card'
    ];
    
    for (const pattern of errorPatterns) {
        if (bodyText.toLowerCase().includes(pattern)) {
            return { success: false, reason: `Error: ${pattern}` };
        }
    }
    
    return { success: null, reason: 'Unknown state' };
}

// ==================== 主支付流程 ====================

async function runPaymentFlow(channel, page, paypalUrl) {
    console.log('\n========== 开始 PayPal 支付流程 V4 ==========');
    console.log(`PayPal URL: ${paypalUrl.substring(0, 80)}...`);
    
    // 1. 打开 Stripe Hosted Checkout 页面
    console.log('\n[步骤 1] 打开 Stripe Hosted Checkout 页面...');
    await page.goto(paypalUrl, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await randomDelay(3000, 5000);
    
    try {
        await page.waitForLoadState('networkidle', { timeout: 30000 });
    } catch (e) {}
    
    await saveDebugInfo(page, 'stripe_page', { step: 'page_loaded' });
    
    // 2. 检测页面状态
    console.log('\n[步骤 2] 检测页面状态...');
    console.log(`📍 当前 URL: ${page.url().substring(0, 80)}`);
    
    // 3. 选择 PayPal 支付方式
    console.log('\n[步骤 3] 选择 PayPal 支付方式...');
    
    try {
        const paypalEl = page.locator('[data-testid="paypal-accordion-item"]').first();
        if (await paypalEl.isVisible({ timeout: 5000 })) {
            await paypalEl.click({ force: true });
            console.log('✅ 已选择 PayPal');
            await randomDelay(500, 1000);
        }
    } catch (e) {
        console.warn(`⚠️ PayPal 选择失败: ${e.message}`);
    }
    
    // 4. 填写账单地址
    console.log('\n[步骤 4] 填写账单地址...');
    const cardInfo = creditCard.getCreditCardInfo();
    
    try {
        const countryEl = page.locator('select[id="billingCountry"]').first();
        if (await countryEl.isVisible({ timeout: 3000 })) {
            await countryEl.selectOption('US');
            console.log('✅ 已选择国家: US');
            await randomDelay(200, 400);
        }
    } catch (e) {}
    
    try {
        const addressEl = page.locator('input[id="billingAddressLine1"]').first();
        if (await addressEl.isVisible({ timeout: 3000 })) {
            await addressEl.fill(cardInfo.address);
            console.log(`✅ 已填写地址`);
            await randomDelay(200, 400);
        }
    } catch (e) {}
    
    try {
        const cityEl = page.locator('input[id="billingLocality"]').first();
        if (await cityEl.isVisible({ timeout: 3000 })) {
            await cityEl.fill(cardInfo.city);
            console.log(`✅ 已填写城市`);
            await randomDelay(200, 400);
        }
    } catch (e) {}
    
    try {
        const zipEl = page.locator('input[id="billingPostalCode"]').first();
        if (await zipEl.isVisible({ timeout: 3000 })) {
            await zipEl.fill(cardInfo.zip);
            console.log(`✅ 已填写邮编`);
            await randomDelay(200, 400);
        }
    } catch (e) {}
    
    // 5. 勾选协议（等待元素可交互）
    console.log('\n[步骤 5] 勾选协议...');
    
    const agreementSelectors = [
        '#termsOfServiceConsentCheckbox',
        'input[name="termsOfServiceConsentCheckbox"]',
        '[data-testid="terms-checkbox"]',
        'input[type="checkbox"][id*="term" i]',
        'input[type="checkbox"][class*="term" i]',
        'label:has-text("I agree") + input[type="checkbox"]',
        'input[aria-label*="term" i]'
    ];
    
    let agreementChecked = false;
    for (const sel of agreementSelectors) {
        try {
            const checkbox = page.locator(sel).first();
            
            // 等待元素可见且可交互
            await checkbox.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
            
            if (await checkbox.isVisible({ timeout: 2000 })) {
                // 检查是否已经勾选
                const isChecked = await checkbox.isChecked().catch(() => false);
                if (isChecked) {
                    console.log('✅ 协议已经勾选');
                    agreementChecked = true;
                    break;
                }
                
                // 等待元素可点击（等待disabled状态解除）
                await page.waitForFunction(
                    (selector) => {
                        const el = document.querySelector(selector);
                        return el && !el.disabled && el.offsetParent !== null;
                    },
                    sel,
                    { timeout: 10000 }
                ).catch(() => {});
                
                // 再次检查可点击性
                const isDisabled = await checkbox.isDisabled().catch(() => true);
                if (!isDisabled) {
                    await checkbox.check({ force: true });
                    console.log(`✅ 已勾选协议 (${sel})`);
                    agreementChecked = true;
                    await randomDelay(300, 600);
                    break;
                }
            }
        } catch (e) {
            console.warn(`⚠️ 尝试选择器 ${sel} 失败: ${e.message}`);
        }
    }
    
    if (!agreementChecked) {
        console.warn('⚠️ 无法勾选协议，尝试备用方法...');
        // 备用：直接用JS点击
        try {
            const jsResult = await page.evaluate(() => {
                const checkboxes = document.querySelectorAll('input[type="checkbox"]');
                for (const cb of checkboxes) {
                    if (cb.id && cb.id.toLowerCase().includes('term')) {
                        if (!cb.checked) {
                            cb.click();
                            return cb.id;
                        }
                    }
                }
                return null;
            });
            if (jsResult) {
                console.log(`✅ JS勾选协议: ${jsResult}`);
                agreementChecked = true;
            }
        } catch (e) {}
    }
    
    // 6. 点击提交按钮（优化等待逻辑）
    console.log('\n[步骤 6] 点击提交按钮...');
    
    const submitSelectors = [
        '[data-testid="hosted-payment-submit-button"]',
        'button[data-testid="submit-button"]',
        '#submit-button',
        'button[type="submit"]',
        'button:has-text("Pay")',
        'button:has-text("Continue")',
        'button:has-text("Next")'
    ];
    
    let submitClicked = false;
    
    // 先快速扫描所有按钮，找到第一个可点击的
    for (const sel of submitSelectors) {
        try {
            const submitBtn = page.locator(sel).first();
            
            // 快速检查（不等待）
            const isVisible = await submitBtn.isVisible({ timeout: 2000 }).catch(() => false);
            if (!isVisible) continue;
            
            const isDisabled = await submitBtn.isDisabled({ timeout: 1000 }).catch(() => true);
            
            if (!isDisabled) {
                // 元素可见且可用，直接点击
                await submitBtn.click({ force: true });
                console.log(`✅ 直接点击提交按钮 (${sel})`);
                submitClicked = true;
                await randomDelay(1000, 1500);
                break;
            } else {
                console.log(`⏳ 按钮可见但禁用，等待: ${sel}`);
                // 短暂等待（3秒），不要等太久
                await page.waitForFunction(
                    (selector) => {
                        const btn = document.querySelector(selector);
                        return btn && !btn.disabled;
                    },
                    sel,
                    { timeout: 3000 }
                ).catch(() => {});
                
                // 再次检查
                const nowDisabled = await submitBtn.isDisabled({ timeout: 500 }).catch(() => true);
                if (!nowDisabled) {
                    await submitBtn.click({ force: true });
                    console.log(`✅ 等待后点击提交按钮 (${sel})`);
                    submitClicked = true;
                    await randomDelay(1000, 1500);
                    break;
                }
            }
        } catch (e) {
            console.warn(`⚠️ ${sel}: ${e.message}`);
        }
    }
    
    // 如果常规方法失败，尝试JS点击
    if (!submitClicked) {
        console.log('⚠️ 尝试JS点击提交按钮...');
        try {
            const result = await page.evaluate(() => {
                const buttons = document.querySelectorAll('button, input[type="submit"]');
                for (const btn of buttons) {
                    const text = (btn.textContent || '').toLowerCase();
                    const disabled = btn.disabled || btn.getAttribute('aria-disabled') === 'true';
                    if (!disabled && btn.offsetParent !== null) {
                        if (text.includes('pay') || text.includes('submit') || text.includes('continue') || text.includes('next')) {
                            btn.click();
                            return btn.textContent.trim();
                        }
                    }
                }
                return null;
            });
            if (result) {
                console.log(`✅ JS点击成功: ${result}`);
                submitClicked = true;
            }
        } catch (e) {}
    }
    
    await saveDebugInfo(page, 'stripe_submitted', { step: 'submitted' });
    
    // 7. 等待跳转到 PayPal（优化：更快的检测）
    console.log('\n[步骤 7] 等待跳转到 PayPal...');
    
    let redirectAttempts = 0;
    while (redirectAttempts < 15) {
        const url = page.url();
        if (url.includes('paypal.com')) {
            console.log(`✅ 已跳转到 PayPal`);
            break;
        }
        await randomDelay(500, 1000);  // 缩短检测间隔
        redirectAttempts++;
    }
    
    await saveDebugInfo(page, 'paypal_page', { url: page.url() });
    
    // 8. PayPal 账户创建流程（优化：减少固定等待）
    console.log('\n[步骤 8] PayPal 账户操作...');
    await randomDelay(1500, 2500);  // 缩短等待
    
    // 点击创建账户
    try {
        const createBtn = page.locator("button:has-text('Create an Account'), a:has-text('Create an Account')").first();
        if (await createBtn.isVisible({ timeout: 2000 })) {
            await createBtn.click({ force: true });
            console.log('✅ 点击创建账户');
            await randomDelay(1000, 2000);  // 缩短等待
        }
    } catch (e) {}
    
    // 填写邮箱
    console.log('\n[步骤 9] 填写 PayPal 邮箱...');
    const randomPrefix = Math.random().toString(36).substring(2, 12);
    const paypalEmail = `${randomPrefix}@hotmail.com`;
    console.log(`📧 PayPal 邮箱: ${paypalEmail}`);
    
    // 尝试多种邮箱输入框选择器
    const emailSelectors = [
        '#login_email',
        'input[type="email"][name="email"]',
        'input[type="email"][autocomplete="email"]',
        'input[id="email"]',
        'input[name="login_email"]',
        'input[placeholder*="email" i]',
        'input[autocomplete="email"]'
    ];
    
    let emailFilled = false;
    for (const sel of emailSelectors) {
        try {
            const emailEl = page.locator(sel).first();
            
            // 等待元素出现（最多5秒）
            await emailEl.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
            
            if (await emailEl.isVisible({ timeout: 1000 }).catch(() => false)) {
                await emailEl.fill(paypalEmail);
                console.log(`✅ 已填写邮箱 (${sel})`);
                await randomDelay(200, 400);
                emailFilled = true;
                break;
            }
        } catch (e) {
            console.warn(`⚠️ 邮箱选择器 ${sel} 失败: ${e.message}`);
        }
    }
    
    // 如果没找到，尝试点击"使用不同邮箱"或创建账户链接
    if (!emailFilled) {
        console.log('⚠️ 未找到邮箱输入框，尝试其他方式...');
        try {
            const linkSelectors = [
                "a:has-text('Create an Account')",
                "a:has-text('Sign up')", 
                "button:has-text('Create an Account')",
                "button:has-text('Sign up')"
            ];
            for (const sel of linkSelectors) {
                try {
                    const link = page.locator(sel).first();
                    if (await link.isVisible({ timeout: 1000 }).catch(() => false)) {
                        await link.click({ force: true });
                        console.log(`✅ 点击了: ${sel}`);
                        await randomDelay(1000, 2000);
                        break;
                    }
                } catch (e) {}
            }
        } catch (e) {}
    }
    
    // 点击继续
    try {
        const continueBtn = page.locator("button:has-text('Continue'), button:has-text('Next'), button:has-text('Proceed')").first();
        if (await continueBtn.isVisible({ timeout: 2000 })) {
            await continueBtn.click({ force: true });
            console.log('✅ 点击继续');
            await randomDelay(1000, 2000);
        }
    } catch (e) {}
    
    await saveDebugInfo(page, 'paypal_card_form', { step: 'card_form' });
    
    // 10. 填写信用卡信息（在 iframe 中）
    console.log('\n[步骤 10] 填写信用卡信息...');
    
    // 缩短 iframe 加载等待
    await randomDelay(1000, 2000);
    
    // 获取所有 frames
    const allFrames = page.frames();
    let cardFrame = null;
    
    console.log(`📊 找到 ${allFrames.length} 个 iframe/frame`);
    
    // 查找信用卡表单 frame
    for (const f of allFrames) {
        try {
            const url = f.url() || '';
            if (url.includes('paypal') && (url.includes('card') || url.includes('cc') || url.includes('checkout'))) {
                cardFrame = f;
                console.log(`✅ 找到信用卡 frame: ${url.substring(0, 80)}`);
                break;
            }
        } catch (e) {}
    }
    
    // 如果没找到，尝试等待
    if (!cardFrame) {
        console.log('⏳ 等待信用卡 iframe 加载...');
        try {
            cardFrame = await page.waitForFrame(f => {
                const url = f.url() || '';
                return url.includes('paypal') && !url.includes('auth');
            }, { timeout: 15000 }).catch(() => null);
        } catch (e) {}
    }
    
    if (cardFrame) {
        console.log('✅ 在 iframe 中填写信用卡...');
        
        // 等待 iframe 内容加载
        await cardFrame.waitForLoadState('domcontentloaded', { timeout: 10000 }).catch(() => {});
        await randomDelay(1000, 2000);
        
        // 卡号
        const cardSelectors = [
            'input[name="card-number"]',
            '#card-number',
            'input[autocomplete="cc-number"]',
            'input[placeholder*="card" i]',
            '[data-testid="card-number"]'
        ];
        
        for (const sel of cardSelectors) {
            try {
                const el = cardFrame.locator(sel).first();
                if (await el.isVisible({ timeout: 2000 }).catch(() => false)) {
                    await el.fill(cardInfo.cardNumber);
                    console.log(`✅ 已填写卡号`);
                    await randomDelay(300, 600);
                    break;
                }
            } catch (e) {}
        }
        
        // 过期日期
        const expiryDate = `${cardInfo.expiryMonth}/${cardInfo.expiryYear}`;
        const expirySelectors = [
            'input[name="expiry"]',
            '#expiry',
            'input[autocomplete="cc-exp"]',
            '[data-testid="expiry"]'
        ];
        
        for (const sel of expirySelectors) {
            try {
                const el = cardFrame.locator(sel).first();
                if (await el.isVisible({ timeout: 2000 }).catch(() => false)) {
                    await el.fill(expiryDate);
                    console.log(`✅ 已填写过期日期: ${expiryDate}`);
                    await randomDelay(300, 600);
                    break;
                }
            } catch (e) {}
        }
        
        // CVV
        const cvvSelectors = [
            'input[name="cvv"]',
            '#cvv',
            'input[autocomplete="cc-csc"]',
            '[data-testid="cvv"]'
        ];
        
        for (const sel of cvvSelectors) {
            try {
                const el = cardFrame.locator(sel).first();
                if (await el.isVisible({ timeout: 2000 }).catch(() => false)) {
                    await el.fill(cardInfo.cvv);
                    console.log(`✅ 已填写 CVV`);
                    await randomDelay(300, 600);
                    break;
                }
            } catch (e) {}
        }
        
        // 持卡人姓名
        const nameSelectors = [
            'input[name="card-holder-name"]',
            '#card-holder-name',
            'input[autocomplete="cc-name"]'
        ];
        
        for (const sel of nameSelectors) {
            try {
                const el = cardFrame.locator(sel).first();
                if (await el.isVisible({ timeout: 2000 }).catch(() => false)) {
                    await el.fill(cardInfo.cardholderName);
                    console.log(`✅ 已填写持卡人: ${cardInfo.cardholderName}`);
                    await randomDelay(300, 600);
                    break;
                }
            } catch (e) {}
        }
    } else {
        console.log('⚠️ 未找到信用卡 iframe，尝试在主页面填写...');
        
        // 在主页面尝试填写
        const mainSelectors = {
            card: ['#card-number', 'input[name="card-number"]'],
            expiry: ['#expiry', 'input[name="expiry"]'],
            cvv: ['#cvv', 'input[name="cvv"]']
        };
        
        for (const [field, selectors] of Object.entries(mainSelectors)) {
            for (const sel of selectors) {
                try {
                    const el = page.locator(sel).first();
                    if (await el.isVisible({ timeout: 1000 }).catch(() => false)) {
                        if (field === 'expiry') {
                            await el.fill(`${cardInfo.expiryMonth}/${cardInfo.expiryYear}`);
                        } else if (field === 'card') {
                            await el.fill(cardInfo.cardNumber);
                        } else {
                            await el.fill(cardInfo.cvv);
                        }
                        console.log(`✅ 主页面填写: ${field}`);
                        break;
                    }
                } catch (e) {}
            }
        }
    }
    
    await saveDebugInfo(page, 'paypal_card_filled', { step: 'card_filled' });
    
    // 11. 填写手机号（使用数据库手机号）
    console.log('\n[步骤 11] 获取并填写手机号...');
    
    let phoneData = null;
    try {
        phoneData = await db.getAvailablePayPalPhone('US');
        if (phoneData) {
            console.log(`📱 手机号: ${phoneData.phone}`);
            
            // 锁定手机号
            await db.lockPayPalPhone(phoneData.phone, `paypal-${Date.now()}`);
            
            // 尝试填写手机号
            try {
                const phoneSelectors = [
                    'input[name="phone"]', '#phone', 
                    'input[type="tel"]', 'input[autocomplete="tel"]'
                ];
                
                for (const sel of phoneSelectors) {
                    const el = page.locator(sel).first();
                    if (await el.isVisible({ timeout: 1000 }).catch(() => false)) {
                        await el.fill(phoneData.phone);
                        console.log('✅ 已填写手机号');
                        await randomDelay(200, 400);
                        break;
                    }
                }
            } catch (e) {}
        }
    } catch (e) {
        console.warn(`⚠️ 获取手机号失败: ${e.message}`);
    }
    
    // 12. 点击支付按钮（关键步骤）
    console.log('\n[步骤 12] 点击支付按钮...');
    
    // 首先尝试点击 iframe 内的按钮
    let clicked = false;
    
    // 获取所有 frames 并查找支付按钮
    const frames = page.frames();
    console.log(`📊 页面共有 ${frames.length} 个 iframe/frame`);
    
    for (let i = 0; i < frames.length; i++) {
        const frame = frames[i];
        try {
            const frameUrl = frame.url() || '';
            if (!frameUrl.includes('paypal')) continue;
            
            console.log(`🔍 检查 frame ${i}: ${frameUrl.substring(0, 60)}...`);
            
            // 尝试在 frame 中查找支付按钮
            const buttonTexts = ['Pay Now', 'Pay', 'Subscribe', 'Agree & Subscribe', 'Create Account & Pay Now', 'Agree and Subscribe'];
            
            for (const text of buttonTexts) {
                try {
                    const btns = await frame.locator(`button:has-text("${text}")`).all();
                    if (btns.length > 0) {
                        for (const btn of btns) {
                            try {
                                if (await btn.isVisible()) {
                                    const btnText = await btn.textContent();
                                    console.log(`✅ 在 frame ${i} 找到按钮: "${btnText}"`);
                                    await btn.click({ force: true });
                                    clicked = true;
                                    await randomDelay(1000, 1500);  // 缩短等待
                                    break;
                                }
                            } catch (e) {}
                        }
                    }
                } catch (e) {}
                if (clicked) break;
            }
            
            if (clicked) break;
        } catch (e) {
            console.log(`⚠️ frame ${i} 检查失败: ${e.message}`);
        }
    }
    
    // 如果 iframe 中没有找到，在主页面查找
    if (!clicked) {
        console.log('⚠️ iframe 中未找到按钮，尝试主页面...');
        
        // 尝试多种支付按钮选择器
        const paySelectors = [
            // 文本匹配
            "button:has-text('Pay Now')",
            "button:has-text('Pay')",
            "button:has-text('Agree & Subscribe')",
            "button:has-text('Agree and Subscribe')",
            "button:has-text('Subscribe')",
            "button:has-text('Create Account & Pay Now')",
            "button:has-text('Confirm')",
        ];
        
        for (const sel of paySelectors) {
            try {
                const btns = await page.locator(sel).all();
                for (const btn of btns) {
                    try {
                        if (await btn.isVisible()) {
                            const btnText = await btn.textContent();
                            console.log(`✅ 找到主页面按钮 "${btnText}" (${sel})`);
                            await btn.click({ force: true });
                            clicked = true;
                            await randomDelay(1000, 1500);  // 缩短等待
                            break;
                        }
                    } catch (e) {}
                }
            } catch (e) {}
            if (clicked) break;
        }
    }
    
    // 备用：使用 JS 点击
    if (!clicked) {
        console.log('⚠️ 使用 JS 点击支付按钮...');
        try {
            const result = await page.evaluate(() => {
                // 查找所有按钮
                const allButtons = document.querySelectorAll('button');
                let clickedText = '';
                
                for (const btn of allButtons) {
                    const text = (btn.textContent || '').trim().toLowerCase();
                    if (text.includes('pay') || text.includes('subscribe') || text.includes('agree')) {
                        if (btn.offsetParent !== null) { // 检查是否可见
                            btn.click();
                            clickedText = btn.textContent.trim();
                            return clickedText;
                        }
                    }
                }
                return 'not found: ' + allButtons.length + ' buttons';
            });
            console.log(`📝 JS 点击结果: ${result}`);
            if (result && !result.includes('not found')) {
                clicked = true;
            }
        } catch (e) {
            console.warn(`⚠️ JS 点击失败: ${e.message}`);
        }
        await randomDelay(1000, 1500);  // 缩短等待
    }
    
    console.log(`📍 点击结果: ${clicked ? '✅ 已点击' : '❌ 未点击'}`);
    await saveDebugInfo(page, 'paypal_pay_clicked', { step: 'pay_clicked', clicked });
    
    // 13. 等待验证码（如果需要）
    console.log('\n[步骤 13] 检查是否需要验证码...');
    
    const needsVerification = await waitForPhoneVerification(page, 120);
    
    if (needsVerification === true && phoneData) {
        console.log('\n[验证码] 需要手机验证，获取验证码...');
        
        // 获取验证码
        const apiKey = phoneData.sms_api_key || phoneData.api_key || '';
        const apiUrl = phoneData.api_url || '';
        
        const code = await getPayPalVerificationCode(phoneData.phone, apiKey, apiUrl);
        
        if (code) {
            // 提交验证码
            await submitVerificationCode(page, code);
            await randomDelay(3000, 5000);
        } else {
            console.log('⚠️ 无法自动获取验证码，请在浏览器中手动输入');
        }
    }
    
    // 14. 检测支付结果
    console.log('\n[步骤 14] 检测支付结果...');
    
    let paymentResult = await checkPaymentSuccess(page);
    
    // 如果还没确定，等待一下再检查
    if (paymentResult.success === null) {
        console.log('⏳ 等待页面稳定...');
        await page.waitForTimeout(10000);
        paymentResult = await checkPaymentSuccess(page);
    }
    
    await saveDebugInfo(page, 'paypal_final', { 
        step: 'final', 
        result: paymentResult 
    });
    
    // 15. 保存结果
    console.log('\n========== 支付流程完成 ==========');
    console.log(`支付结果: ${paymentResult.success ? '✅ 成功' : paymentResult.success === false ? '❌ 失败' : '⏳ 未知'}`);
    console.log(`原因: ${paymentResult.reason}`);
    console.log('💡 浏览器保持打开，请查看最终状态');
    
    return paymentResult;
}

// ==================== 主函数 ====================

async function main() {
    console.log('='.repeat(60));
    console.log('PayPal 支付流程测试 V4 - 完整版');
    console.log('='.repeat(60));
    console.log('整合模块:');
    console.log('  - BrowserChannel (浏览器)');
    console.log('  - 数据库模块 (手机号)');
    console.log('  - 信用卡模块 (卡信息)');
    console.log('  - SMS 模块 (验证码)');
    console.log('='.repeat(60));
    
    // 1. 获取 Checkout Session
    const session = await getCheckoutSession();
    
    if (!session || !session.paypal_url) {
        console.error('❌ 没有找到有效的 Checkout Session');
        process.exit(1);
    }
    
    const paypalUrl = session.paypal_url;
    
    // 2. 打开浏览器（US 地区）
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
        
        // 3. 运行支付流程
        const result = await runPaymentFlow(channel, page, paypalUrl);
        
        // 4. 保持浏览器打开
        console.log('\n💡 流程完成，浏览器保持打开状态');
        console.log('💡 请查看最终结果并告诉我');
        
        // 永久等待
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
