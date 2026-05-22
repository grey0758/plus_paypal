/**
 * PayPal 支付流程测试脚本 V3
 * 
 * 基于 gpt-paypal-module 的浏览器调用方式
 * - 自动代理选择 US 地区（确保能打开 Stripe Hosted Checkout）
 * - 使用当前项目的手机号获取模块
 * - 填写银行卡信息
 * - 支付完成后保持浏览器打开供用户查看
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { BrowserChannel } = require('./bitbrowser-module/browser-channel');
const smsCode = require('./sms-code');
const creditCard = require('./credit-card');

// 调试目录
const DEBUG_DIR = path.join(__dirname, 'debug_paypal_payment_v3');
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
            const session = rows[0];
            console.log('========== 获取到 Checkout Session ==========');
            console.log(`Email: ${session.email}`);
            console.log(`PayPal URL: ${session.paypal_url ? session.paypal_url.substring(0, 80) + '...' : 'null'}`);
            return session;
        }
        return null;
    } finally {
        await conn.end();
    }
}

async function getPaypalPhone() {
    const conn = await mysql.createConnection({
        host: process.env.DB_HOST || '103.73.161.157',
        port: Number(process.env.DB_PORT || 3306),
        user: process.env.DB_USER || 'plus_app',
        password: process.env.DB_PASSWORD || 'cwaQT9Zi2WkGHABtzrs5JuUMv1pb',
        database: process.env.DB_NAME || 'plus_papay'
    });
    
    try {
        const [rows] = await conn.query(`
            SELECT * FROM paypal_phones 
            WHERE is_active = 1 AND (status = '正常' OR status = '可用')
            ORDER BY id ASC
            LIMIT 1
        `);
        
        if (rows.length > 0) {
            console.log('========== 获取到 PayPal 手机号 ==========');
            console.log(`Phone: ${rows[0].phone}`);
            console.log(`SMS API Key: ${rows[0].sms_api_key ? '有' : '无'}`);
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
        const screenshotPath = path.join(dir, `${prefix}_${timestamp}.png`);
        await page.screenshot({ path: screenshotPath, fullPage: true });
        console.log(`📸 截图: ${path.basename(screenshotPath)}`);
        
        const html = await page.content();
        const htmlPath = path.join(dir, `${prefix}_${timestamp}.html`);
        fs.writeFileSync(htmlPath, html, 'utf-8');
        console.log(`📄 HTML: ${path.basename(htmlPath)}`);
        
        const infoPath = path.join(dir, `${prefix}_${timestamp}.json`);
        fs.writeFileSync(infoPath, JSON.stringify({
            timestamp: new Date().toISOString(),
            url: page.url(),
            title: await page.title(),
            ...info
        }, null, 2), 'utf-8');
    } catch (e) {
        console.warn(`⚠️ 调试保存失败: ${e.message}`);
    }
}

// ==================== 人类化操作 ====================

function randomDelay(min = 500, max = 1500) {
    return new Promise(r => setTimeout(r, Math.random() * (max - min) + min));
}

async function humanClick(page, selector) {
    try {
        const element = page.locator(selector).first();
        await element.waitFor({ state: 'visible', timeout: 5000 });
        await element.hover();
        await randomDelay(200, 500);
        await element.click({ force: true });
    } catch (e) {
        console.warn(`⚠️ 点击失败: ${selector}`);
    }
}

async function clearAndType(page, selector, text) {
    try {
        const input = page.locator(selector).first();
        await input.waitFor({ state: 'visible', timeout: 5000 });
        await input.click({ clickCount: 3 });
        await input.fill('');
        await randomDelay(150, 400);
        
        for (const char of text) {
            await input.type(char, { delay: Math.random() * 100 + 50 });
        }
    } catch (e) {
        console.warn(`⚠️ 输入失败: ${selector}`);
    }
}

// ==================== 错误检测 ====================

async function checkCriticalErrors(page) {
    try {
        const bodyText = await page.evaluate(() => document.body.innerText).catch(() => '');
        
        if (bodyText.includes("We couldn't load the security challenge") ||
            bodyText.includes("You have been blocked") ||
            bodyText.includes("Return to merchant")) {
            return { error: true, message: '安全拦截' };
        }
        
        if (bodyText.includes("different phone number") ||
            bodyText.includes("unable to complete your request")) {
            return { error: true, message: '手机号被拒绝' };
        }
        
        if (bodyText.includes("Your account is limited") ||
            bodyText.includes("card has been declined")) {
            return { error: true, message: '银行卡被拒绝' };
        }
        
        if (bodyText.includes("couldn't load")) {
            return { error: true, message: '页面加载失败' };
        }
    } catch (e) {}
    
    return { error: false };
}

// ==================== 支付流程 ====================

async function runPaymentFlow(channel, page, paypalUrl, phoneData = null) {
    console.log('\n========== 开始 PayPal 支付流程 ==========');
    console.log(`PayPal URL: ${paypalUrl.substring(0, 80)}...`);
    console.log(`Phone Data: ${phoneData ? phoneData.phone : '无'}`);
    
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
    const currentUrl = page.url();
    console.log(`📍 当前 URL: ${currentUrl.substring(0, 100)}`);
    
    const amountText = await page.evaluate(() => {
        const els = document.querySelectorAll('[class*="amount"], [class*="price"], [class*="total"]');
        for (const el of els) {
            const text = el.textContent.trim();
            if (/\$[\d,]+\.?\d*/.test(text)) {
                return text;
            }
        }
        return null;
    }).catch(() => null);
    
    if (amountText) {
        console.log(`💰 支付金额: ${amountText}`);
    }
    
    // 3. 选择 PayPal 支付方式
    console.log('\n[步骤 3] 选择 PayPal 支付方式...');
    
    const paypalSelectors = [
        '[data-testid="paypal-accordion-item"]',
        'div[data-testid="paypal-accordion-item"]',
        '.paypal-accordion-item',
        'input[value="paypal"]'
    ];
    
    for (const sel of paypalSelectors) {
        try {
            const el = page.locator(sel).first();
            if (await el.isVisible({ timeout: 2000 }).catch(() => false)) {
                console.log(`✅ 找到 PayPal 元素: ${sel}`);
                await el.click({ force: true });
                await randomDelay(500, 1000);
                break;
            }
        } catch (e) {}
    }
    
    await saveDebugInfo(page, 'paypal_selected', { step: 'paypal_selected' });
    
    // 4. 填写 Stripe 账单表单
    console.log('\n[步骤 4] 填写 Stripe 账单表单...');
    
    // 获取信用卡信息
    const cardInfo = creditCard.getCreditCardInfo();
    console.log(`💳 信用卡: ${cardInfo.cardNumber.substring(0, 4)}****${cardInfo.cardNumber.slice(-4)}`);
    
    // 选择国家
    try {
        const countryEl = page.locator('select[id="billingCountry"], select[name="billingCountry"]').first();
        if (await countryEl.isVisible({ timeout: 2000 }).catch(() => false)) {
            await countryEl.selectOption('US');
            console.log('✅ 已选择国家: US');
            await randomDelay(300, 600);
        }
    } catch (e) {}
    
    // 填写地址
    try {
        const addressEl = page.locator('input[id="billingAddressLine1"], input[name="billingAddressLine1"]').first();
        if (await addressEl.isVisible({ timeout: 2000 }).catch(() => false)) {
            await addressEl.fill(cardInfo.address);
            console.log(`✅ 已填写地址: ${cardInfo.address}`);
            await randomDelay(200, 400);
        }
    } catch (e) {}
    
    // 填写城市
    try {
        const cityEl = page.locator('input[id="billingLocality"], input[name="billingLocality"]').first();
        if (await cityEl.isVisible({ timeout: 2000 }).catch(() => false)) {
            await cityEl.fill(cardInfo.city);
            console.log(`✅ 已填写城市: ${cardInfo.city}`);
            await randomDelay(200, 400);
        }
    } catch (e) {}
    
    // 填写邮编
    try {
        const zipEl = page.locator('input[id="billingPostalCode"], input[name="billingPostalCode"]').first();
        if (await zipEl.isVisible({ timeout: 2000 }).catch(() => false)) {
            await zipEl.fill(cardInfo.zip);
            console.log(`✅ 已填写邮编: ${cardInfo.zip}`);
            await randomDelay(200, 400);
        }
    } catch (e) {}
    
    await randomDelay(500, 1000);
    
    // 5. 勾选协议
    console.log('\n[步骤 5] 勾选协议...');
    
    const checkboxSelectors = [
        '#termsOfServiceConsentCheckbox',
        '[data-testid="tos-checkbox"]',
        'input[type="checkbox"]'
    ];
    
    for (const sel of checkboxSelectors) {
        try {
            const el = page.locator(sel).first();
            if (await el.isVisible({ timeout: 1000 }).catch(() => false)) {
                await el.check({ force: true });
                console.log('✅ 已勾选协议');
                await randomDelay(300, 600);
                break;
            }
        } catch (e) {}
    }
    
    // 6. 点击提交按钮
    console.log('\n[步骤 6] 点击提交按钮...');
    
    try {
        const btn = await page.locator('[data-testid="hosted-payment-submit-button"]').first();
        if (await btn.isVisible({ timeout: 2000 }).catch(() => false)) {
            console.log('✅ 点击提交按钮');
            await btn.click({ force: true });
            await randomDelay(1000, 2000);
        }
    } catch (e) {
        console.warn(`⚠️ 提交按钮点击失败: ${e.message}`);
    }
    
    await saveDebugInfo(page, 'stripe_submitted', { step: 'submitted' });
    
    // 7. 等待跳转到 PayPal
    console.log('\n[步骤 7] 等待跳转到 PayPal...');
    
    let redirectAttempts = 0;
    while (redirectAttempts < 30) {
        const url = page.url();
        
        if (url.includes('paypal.com')) {
            console.log(`✅ 已跳转到 PayPal: ${url.substring(0, 80)}...`);
            break;
        }
        
        const error = await checkCriticalErrors(page);
        if (error.error) {
            console.log(`⚠️ 检测到错误: ${error.message}`);
        }
        
        await randomDelay(1000, 2000);
        redirectAttempts++;
    }
    
    await saveDebugInfo(page, 'paypal_page', { url: page.url() });
    
    // 8. PayPal 页面操作
    console.log('\n[步骤 8] PayPal 账户操作...');
    await randomDelay(3000, 5000);
    
    // 点击创建账户
    const createBtnSelectors = [
        "button:has-text('Create an Account')",
        "button:has-text('Create an account')",
        "a:has-text('Create an Account')"
    ];
    
    for (const sel of createBtnSelectors) {
        try {
            const el = page.locator(sel).first();
            if (await el.isVisible({ timeout: 2000 }).catch(() => false)) {
                console.log('✅ 点击创建账户按钮');
                await el.click({ force: true });
                await randomDelay(2000, 4000);
                break;
            }
        } catch (e) {}
    }
    
    await saveDebugInfo(page, 'paypal_email_form', { url: page.url() });
    
    // 9. 填写 PayPal 邮箱
    console.log('\n[步骤 9] 填写 PayPal 邮箱...');
    
    const emailSelectors = ['#login_email', 'input[type="email"][name="email"]', 'input[autocomplete="email"]'];
    const randomPrefix = Math.random().toString(36).substring(2, 12);
    const paypalEmail = `${randomPrefix}@hotmail.com`;
    console.log(`📧 PayPal 邮箱: ${paypalEmail}`);
    
    for (const sel of emailSelectors) {
        try {
            const el = page.locator(sel).first();
            if (await el.isVisible({ timeout: 2000 }).catch(() => false)) {
                await el.fill(paypalEmail);
                console.log('✅ 已填写 PayPal 邮箱');
                await randomDelay(300, 600);
                break;
            }
        } catch (e) {}
    }
    
    // 点击继续
    const continueSelectors = ["button:has-text('Continue')", "button:has-text('Next')", "button[type='submit']"];
    for (const sel of continueSelectors) {
        try {
            const el = page.locator(sel).first();
            if (await el.isVisible({ timeout: 2000 }).catch(() => false)) {
                console.log('✅ 点击继续按钮');
                await el.click({ force: true });
                await randomDelay(2000, 4000);
                break;
            }
        } catch (e) {}
    }
    
    await saveDebugInfo(page, 'paypal_card_form', { step: 'card_form' });
    
    // 10. 填写信用卡信息（关键步骤）
    console.log('\n[步骤 10] 填写信用卡信息...');
    
    const cardInputSelectors = [
        '#card-number',
        'input[name="card-number"]',
        'input[data-testid="card-number-input"]',
        'input[autocomplete="cc-number"]',
        'input[placeholder*="card" i]'
    ];
    
    for (const sel of cardInputSelectors) {
        try {
            const el = page.locator(sel).first();
            if (await el.isVisible({ timeout: 2000 }).catch(() => false)) {
                await el.fill(cardInfo.cardNumber);
                console.log(`✅ 已填写卡号: ${cardInfo.cardNumber}`);
                await randomDelay(300, 600);
                break;
            }
        } catch (e) {}
    }
    
    // 填写过期日期
    const expirySelectors = [
        '#expiry',
        'input[name="expiry"]',
        'input[data-testid="card-expiry-input"]',
        'input[autocomplete="cc-exp"]'
    ];
    
    const expiryDate = `${cardInfo.expiryMonth}/${cardInfo.expiryYear}`;
    for (const sel of expirySelectors) {
        try {
            const el = page.locator(sel).first();
            if (await el.isVisible({ timeout: 2000 }).catch(() => false)) {
                await el.fill(expiryDate);
                console.log(`✅ 已填写过期日期: ${expiryDate}`);
                await randomDelay(200, 400);
                break;
            }
        } catch (e) {}
    }
    
    // 填写 CVV
    const cvvSelectors = [
        '#cvv',
        'input[name="cvv"]',
        'input[data-testid="card-cvv-input"]',
        'input[autocomplete="cc-csc"]'
    ];
    
    for (const sel of cvvSelectors) {
        try {
            const el = page.locator(sel).first();
            if (await el.isVisible({ timeout: 2000 }).catch(() => false)) {
                await el.fill(cardInfo.cvv);
                console.log(`✅ 已填写 CVV`);
                await randomDelay(200, 400);
                break;
            }
        } catch (e) {}
    }
    
    // 填写持卡人姓名
    const nameSelectors = [
        '#card-holder-name',
        'input[name="card-holder-name"]',
        'input[autocomplete="cc-name"]'
    ];
    
    for (const sel of nameSelectors) {
        try {
            const el = page.locator(sel).first();
            if (await el.isVisible({ timeout: 2000 }).catch(() => false)) {
                await el.fill(cardInfo.cardholderName);
                console.log(`✅ 已填写持卡人: ${cardInfo.cardholderName}`);
                await randomDelay(200, 400);
                break;
            }
        } catch (e) {}
    }
    
    await saveDebugInfo(page, 'paypal_card_filled', { step: 'card_filled' });
    
    // 11. 填写手机号（如果有）
    if (phoneData) {
        console.log('\n[步骤 11] 填写手机号...');
        
        const phoneSelectors = [
            '#phone',
            'input[name="phone"]',
            'input[type="tel"]',
            'input[autocomplete="tel"]'
        ];
        
        for (const sel of phoneSelectors) {
            try {
                const el = page.locator(sel).first();
                if (await el.isVisible({ timeout: 2000 }).catch(() => false)) {
                    await el.fill(phoneData.phone);
                    console.log(`✅ 已填写手机号: ${phoneData.phone}`);
                    await randomDelay(200, 400);
                    break;
                }
            } catch (e) {}
        }
    }
    
    // 12. 点击继续到支付
    console.log('\n[步骤 12] 点击继续到支付...');
    
    const payNowSelectors = [
        "button:has-text('Pay Now')",
        "button:has-text('Continue to Payment')",
        "button:has-text('Agree & Subscribe')",
        "button:has-text('Subscribe')",
        "button:has-text('Pay')"
    ];
    
    for (const sel of payNowSelectors) {
        try {
            const el = page.locator(sel).first();
            if (await el.isVisible({ timeout: 2000 }).catch(() => false)) {
                console.log(`✅ 点击: ${sel}`);
                await el.click({ force: true });
                await randomDelay(2000, 4000);
                break;
            }
        } catch (e) {}
    }
    
    await saveDebugInfo(page, 'paypal_final', { step: 'final' });
    
    console.log('\n========== 暂停：等待手动操作 ==========');
    console.log('💡 浏览器保持打开状态');
    console.log('💡 请手动完成以下步骤：');
    console.log('   1. 确认支付信息');
    console.log('   2. 完成手机号验证（如需要）');
    console.log('   3. 确认支付');
    console.log('💡 支付完成后请告诉我结果');
    
    // 保持浏览器打开
    await new Promise(() => {});
    
    return { success: true, url: page.url() };
}

// ==================== 主函数 ====================

async function main() {
    console.log('='.repeat(60));
    console.log('PayPal 支付流程测试 V3');
    console.log('='.repeat(60));
    console.log('特点:');
    console.log('  - 自动选择 US 地区代理');
    console.log('  - 使用当前项目的手机号获取模块');
    console.log('  - 填写信用卡信息');
    console.log('  - 支付完成后保持浏览器打开');
    console.log('='.repeat(60));
    
    // 1. 获取 Checkout Session
    const session = await getCheckoutSession();
    
    if (!session || !session.paypal_url) {
        console.error('❌ 没有找到有效的 Checkout Session');
        process.exit(1);
    }
    
    const paypalUrl = session.paypal_url;
    
    // 2. 获取 PayPal 手机号
    const phoneData = await getPaypalPhone();
    if (phoneData) {
        console.log(`📱 PayPal 手机号: ${phoneData.phone}`);
    }
    
    // 3. 打开浏览器（使用 US 地区）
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
        
        // 4. 运行支付流程
        const result = await runPaymentFlow(channel, page, paypalUrl, phoneData);
        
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
