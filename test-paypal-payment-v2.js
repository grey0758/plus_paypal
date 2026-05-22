/**
 * PayPal 支付流程测试脚本 V2
 * 
 * 基于 gpt-paypal-module 的浏览器调用方式
 * - 自动代理选择 US 地区（确保能打开 Stripe Hosted Checkout）
 * - 复用当前项目的手机号获取和验证码模块
 * - 支付完成后保持浏览器打开供用户查看
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { BrowserChannel } = require('./bitbrowser-module/browser-channel');

// 调试目录
const DEBUG_DIR = path.join(__dirname, 'debug_paypal_payment_v2');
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

async function runPaymentFlow(channel, page, paypalUrl) {
    console.log('\n========== 开始 PayPal 支付流程 ==========');
    console.log(`PayPal URL: ${paypalUrl.substring(0, 80)}...`);
    
    // 1. 打开 Stripe Hosted Checkout 页面
    console.log('\n[步骤 1] 打开 Stripe Hosted Checkout 页面...');
    await page.goto(paypalUrl, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await randomDelay(3000, 5000);
    
    // 等待页面加载完成
    try {
        await page.waitForLoadState('networkidle', { timeout: 30000 });
    } catch (e) {}
    
    await saveDebugInfo(page, 'stripe_page', { step: 'page_loaded' });
    
    // 2. 检测页面状态
    console.log('\n[步骤 2] 检测页面状态...');
    const currentUrl = page.url();
    console.log(`📍 当前 URL: ${currentUrl.substring(0, 100)}`);
    
    // 检查金额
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
    } else {
        console.log(`💰 未检测到金额（可能是 0 元促销订单）`);
    }
    
    // 3. 选择 PayPal 支付方式
    console.log('\n[步骤 3] 选择 PayPal 支付方式...');
    
    const paypalSelectors = [
        '[data-testid="paypal-accordion-item"]',
        'div[data-testid="paypal-accordion-item"]',
        '.paypal-accordion-item',
        'input[value="paypal"]',
        'text=PayPal'
    ];
    
    let paypalSelected = false;
    for (const sel of paypalSelectors) {
        try {
            const el = page.locator(sel).first();
            const visible = await el.isVisible({ timeout: 2000 }).catch(() => false);
            
            if (visible) {
                console.log(`✅ 找到 PayPal 元素: ${sel}`);
                await el.click({ force: true });
                paypalSelected = true;
                await randomDelay(500, 1000);
                break;
            }
        } catch (e) {
            console.log(`⚠️ 选择器 ${sel} 失败: ${e.message}`);
        }
    }
    
    if (!paypalSelected) {
        console.log('⚠️ 未找到 PayPal 选择器，尝试 JS 点击...');
        await page.evaluate(() => {
            // 点击 PayPal accordion
            const el = document.querySelector('[data-testid="paypal-accordion-item"]');
            if (el) {
                el.click();
                return 'clicked paypal-accordion-item';
            }
            // 备用
            const radios = document.querySelectorAll('input[type="radio"]');
            for (const r of radios) {
                if (r.value === 'paypal') {
                    r.click();
                    return 'clicked radio paypal';
                }
            }
            return 'not found';
        });
        await randomDelay(500, 1000);
    }
    
    await saveDebugInfo(page, 'paypal_selected', { step: 'paypal_selected' });
    
    // 4. 填写 Stripe 账单表单
    console.log('\n[步骤 4] 填写 Stripe 账单表单...');
    
    // 生成随机美国地址
    const addresses = [
        { address: '1234 Oak Street', city: 'Austin', state: 'TX', zip: '78701' },
        { address: '4521 Maple Ave', city: 'Dallas', state: 'TX', zip: '75201' },
        { address: '789 Pine Road', city: 'Houston', state: 'TX', zip: '77001' },
        { address: '6601 Cedar Blvd', city: 'Phoenix', state: 'AZ', zip: '85001' },
        { address: '8823 Willow Ct', city: 'Orlando', state: 'FL', zip: '32801' },
    ];
    const names = ['James Wilson', 'Mary Johnson', 'Robert Smith', 'Linda Martinez', 'David Lee'];
    
    const billing = addresses[Math.floor(Math.random() * addresses.length)];
    const fullName = names[Math.floor(Math.random() * names.length)];
    
    // 填写国家
    try {
        const countryEl = page.locator('select[id="billingCountry"], select[name="billingCountry"]').first();
        if (await countryEl.isVisible({ timeout: 2000 }).catch(() => false)) {
            await countryEl.selectOption('US');
            console.log('✅ 已选择国家: US');
            await randomDelay(300, 600);
        }
    } catch (e) {
        console.warn(`⚠️ 选择国家失败: ${e.message}`);
    }
    
    // 填写地址
    try {
        const addressEl = page.locator('input[id="billingAddressLine1"], input[name="billingAddressLine1"]').first();
        if (await addressEl.isVisible({ timeout: 2000 }).catch(() => false)) {
            await addressEl.fill(billing.address);
            console.log(`✅ 已填写地址: ${billing.address}`);
            await randomDelay(200, 400);
        }
    } catch (e) {
        console.warn(`⚠️ 填写地址失败: ${e.message}`);
    }
    
    // 填写城市
    try {
        const cityEl = page.locator('input[id="billingLocality"], input[name="billingLocality"]').first();
        if (await cityEl.isVisible({ timeout: 2000 }).catch(() => false)) {
            await cityEl.fill(billing.city);
            console.log(`✅ 已填写城市: ${billing.city}`);
            await randomDelay(200, 400);
        }
    } catch (e) {
        console.warn(`⚠️ 填写城市失败: ${e.message}`);
    }
    
    // 填写邮编
    try {
        const zipEl = page.locator('input[id="billingPostalCode"], input[name="billingPostalCode"]').first();
        if (await zipEl.isVisible({ timeout: 2000 }).catch(() => false)) {
            await zipEl.fill(billing.zip);
            console.log(`✅ 已填写邮编: ${billing.zip}`);
            await randomDelay(200, 400);
        }
    } catch (e) {
        console.warn(`⚠️ 填写邮编失败: ${e.message}`);
    }
    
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
    
    // 6. 点击提交按钮 (Stripe Hosted Checkout 的提交按钮)
    console.log('\n[步骤 6] 点击提交按钮...');
    
    const submitSelectors = [
        '[data-testid="hosted-payment-submit-button"]',
        'button[data-testid="hosted-payment-submit-button"]',
        'button.SubmitButton--complete',
        '.SubmitButton.SubmitButton--complete',
        'button[type="submit"]'
    ];
    
    for (const sel of submitSelectors) {
        try {
            const el = page.locator(sel).first();
            if (await el.isVisible({ timeout: 2000 }).catch(() => false)) {
                console.log(`✅ 找到并点击提交按钮: ${sel}`);
                await el.click({ force: true });
                await randomDelay(1000, 2000);
                break;
            }
        } catch (e) {
            console.log(`⚠️ 选择器 ${sel} 失败: ${e.message}`);
        }
    }
    
    // 备用：直接用 JS 点击
    try {
        const jsClick = await page.evaluate(() => {
            const btn = document.querySelector('[data-testid="hosted-payment-submit-button"]');
            if (btn) {
                btn.click();
                return 'clicked';
            }
            // 备用：查找包含 Subscribe 文字的按钮
            const buttons = document.querySelectorAll('button');
            for (const btn of buttons) {
                if (btn.textContent.includes('Subscribe') || btn.textContent.includes('Continue')) {
                    btn.click();
                    return 'clicked: ' + btn.textContent.trim();
                }
            }
            return 'not found';
        });
        console.log(`📝 JS 点击结果: ${jsClick}`);
    } catch (e) {
        console.warn(`⚠️ JS 点击失败: ${e.message}`);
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
        
        // 检查错误
        const error = await checkCriticalErrors(page);
        if (error.error) {
            console.log(`⚠️ 检测到错误: ${error.message}`);
            await saveDebugInfo(page, 'error_detected', error);
        }
        
        await randomDelay(1000, 2000);
        redirectAttempts++;
        
        if (redirectAttempts % 5 === 0) {
            console.log(`⏳ 等待中... (${redirectAttempts}/30)`);
        }
    }
    
    await saveDebugInfo(page, 'paypal_page', { step: 'paypal_page', url: page.url() });
    
    // 8. PayPal 页面操作
    console.log('\n[步骤 8] PayPal 账户操作...');
    
    // 等待页面加载
    await randomDelay(3000, 5000);
    
    // 点击创建账户（如果有）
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
    
    const emailSelectors = [
        '#login_email',
        'input[type="email"][name="email"]',
        'input[autocomplete="email"]',
        'input[name="email"]'
    ];
    
    // 生成随机邮箱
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
    const continueSelectors = [
        "button:has-text('Continue')",
        "button:has-text('Next')",
        "button:has-text('Continue to Payment')",
        'button[type="submit"]'
    ];
    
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
    
    console.log('\n========== 暂停：等待手动操作 ==========');
    console.log('💡 浏览器保持打开状态');
    console.log('💡 请手动完成以下步骤：');
    console.log('   1. 填写银行卡信息');
    console.log('   2. 填写姓名和手机号');
    console.log('   3. 完成 PayPal 账户创建');
    console.log('   4. 确认支付');
    console.log('💡 支付完成后请告诉我结果');
    
    // 保持浏览器打开
    await new Promise(() => {});
    
    return { success: true, url: page.url() };
}

// ==================== 主函数 ====================

async function main() {
    console.log('='.repeat(60));
    console.log('PayPal 支付流程测试 V2');
    console.log('='.repeat(60));
    console.log('特点:');
    console.log('  - 自动选择 US 地区代理');
    console.log('  - 复用当前项目的手机号和验证码模块');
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
    
    // 3. 打开浏览器（关键：使用 US 地区）
    console.log('\n[初始化] 打开 BitBrowser（US 地区）...');
    
    let channel = null;
    try {
        // 关键：使用 region: 'US' 确保代理是 US 地区
        channel = await BrowserChannel.open({
            proxy: true,
            region: 'US',  // 关键：必须使用 US 地区才能打开 Stripe Hosted Checkout
            scope: 'paypal',
            startUrl: '',
            verifyProxy: false
        });
        
        const page = await channel.getPage();
        console.log(`✅ BitBrowser 已打开，窗口ID: ${channel.windowId}`);
        console.log(`✅ 代理 IP 信息: ${JSON.stringify(channel.proxyIpInfo)}`);
        
        // 4. 运行支付流程
        const result = await runPaymentFlow(channel, page, paypalUrl);
        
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
