/**
 * PayPal 支付流程测试脚本
 * 
 * 功能：
 * 1. 从数据库获取 PayPal 长链接
 * 2. 使用 BitBrowser 打开支付页面
 * 3. 执行 PayPal 支付流程
 * 4. 支付完成后保持浏览器打开供用户查看
 * 
 * 使用方式：
 * node test-paypal-payment.js
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { BrowserChannel } = require('./bitbrowser-module/browser-channel');

const DEBUG_DIR = path.join(__dirname, 'debug_paypal_payment');

// 确保调试目录存在
if (!fs.existsSync(DEBUG_DIR)) {
    fs.mkdirSync(DEBUG_DIR, { recursive: true });
}

// ==================== 配置 ====================

// 账单信息配置（可以从环境变量或硬编码）
const BILLING_CONFIG = {
    country: 'US',
    currency: 'USD',
    // 美国地址池
    addresses: [
        { address: '1234 Oak Street', city: 'Austin', state: 'TX', zip: '78701' },
        { address: '4521 Maple Ave', city: 'Dallas', state: 'TX', zip: '75201' },
        { address: '789 Pine Road', city: 'Houston', state: 'TX', zip: '77001' },
        { address: '6601 Cedar Blvd', city: 'Phoenix', state: 'AZ', zip: '85001' },
        { address: '8823 Willow Ct', city: 'Orlando', state: 'FL', zip: '32801' },
        { address: '9012 Poplar St', city: 'Charlotte', state: 'NC', zip: '28201' },
    ],
    // 姓名池
    names: [
        'James Wilson', 'Mary Johnson', 'Robert Smith', 'Patricia Brown', 'Michael Davis',
        'Linda Martinez', 'William Garcia', 'Barbara Rodriguez', 'David Lee', 'Susan Walker',
    ],
    // PayPal 密码
    paypalPassword: process.env.PAYPAL_PASSWORD || 'Kx8@mQv3!',
    // PayPal 登录邮箱（用于创建 PayPal 账户）
    paypalEmail: '', // 将自动生成
};

// 随机工具函数
function randomInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

function randomChoice(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
}

function randomDelay(min, max) {
    return new Promise(r => setTimeout(r, randomInt(min, max)));
}

// 生成随机美国地址
function generateRandomBilling() {
    const addr = randomChoice(BILLING_CONFIG.addresses);
    const name = randomChoice(BILLING_CONFIG.names);
    const [firstName, ...lastParts] = name.split(' ');
    const lastName = lastParts.join(' ') || firstName;
    
    return {
        name: name,
        firstName: firstName,
        lastName: lastName,
        address: addr.address,
        city: addr.city,
        state: addr.state,
        zip: addr.zip,
        country: BILLING_CONFIG.country,
        paypalEmail: BILLING_CONFIG.paypalEmail || generateRandomPaypalEmail(),
        paypalPassword: BILLING_CONFIG.paypalPassword,
    };
}

// 生成随机 PayPal 邮箱
function generateRandomPaypalEmail() {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    const length = randomInt(10, 13);
    let prefix = '';
    for (let i = 0; i < length; i++) {
        prefix += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return `${prefix}@hotmail.com`;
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
            console.log(`Session ID: ${session.checkout_session_id}`);
            console.log(`PayPal URL: ${session.paypal_url ? session.paypal_url.substring(0, 100) + '...' : 'null'}`);
            console.log(`Status: ${session.status}`);
            return session;
        }
        
        console.log('没有找到待支付的 Checkout Session');
        return null;
    } finally {
        await conn.end();
    }
}

async function updateCheckoutStatus(checkoutSessionId, status) {
    const conn = await mysql.createConnection({
        host: process.env.DB_HOST || '103.73.161.157',
        port: Number(process.env.DB_PORT || 3306),
        user: process.env.DB_USER || 'plus_app',
        password: process.env.DB_PASSWORD || 'cwaQT9Zi2WkGHABtzrs5JuUMv1pb',
        database: process.env.DB_NAME || 'plus_papay'
    });
    
    try {
        await conn.query(
            'UPDATE checkout_sessions SET status = ?, updated_at = NOW() WHERE checkout_session_id = ?',
            [status, checkoutSessionId]
        );
        console.log(`✅ Checkout Session 状态已更新为: ${status}`);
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
        // 保存截图
        const screenshotPath = path.join(dir, `${prefix}_${timestamp}.png`);
        await page.screenshot({ path: screenshotPath, fullPage: true });
        console.log(`📸 截图已保存: ${screenshotPath}`);
        
        // 保存 HTML
        const html = await page.content();
        const htmlPath = path.join(dir, `${prefix}_${timestamp}.html`);
        fs.writeFileSync(htmlPath, html, 'utf-8');
        console.log(`📄 HTML 已保存: ${htmlPath}`);
        
        // 保存信息
        if (Object.keys(info).length > 0) {
            const infoPath = path.join(dir, `${prefix}_${timestamp}.json`);
            fs.writeFileSync(infoPath, JSON.stringify({
                timestamp: new Date().toISOString(),
                url: page.url(),
                title: await page.title(),
                ...info
            }, null, 2), 'utf-8');
            console.log(`📝 信息已保存: ${infoPath}`);
        }
    } catch (e) {
        console.warn(`⚠️ 调试保存失败: ${e.message}`);
    }
}

// ==================== 错误检测 ====================

async function checkCriticalErrors(page) {
    try {
        const allFrames = [page, ...page.frames()];
        
        for (const frame of allFrames) {
            // 检查通用错误
            const errorText = await frame.evaluate(() => {
                const el = document.querySelector('[data-testid="generic-error-title"]');
                return el ? el.textContent : '';
            }).catch(() => '');
            
            if (errorText.includes("couldn't load") || errorText.includes("blocked") || errorText.includes("Return to merchant")) {
                return { error: true, message: errorText };
            }
            
            // 检查页面文本
            const bodyText = await frame.evaluate(() => document.body.innerText).catch(() => '');
            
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
        }
    } catch (e) {
        console.warn(`⚠️ 错误检测失败: ${e.message}`);
    }
    
    return { error: false };
}

// ==================== 滑块处理 ====================

async function solveSlider(page) {
    // 检查滑块
    const sliderSelectors = [
        '.captcha__frame__bottom .sliderContainer .slider',
        '#captcha__frame__bottom .sliderContainer .slider',
        '[class*="sliderContainer"] [class*="slider"]',
        '.sliderContainer .slider',
        '#slider'
    ];
    
    for (const sel of sliderSelectors) {
        try {
            const slider = page.locator(sel).first();
            const visible = await slider.isVisible({ timeout: 2000 }).catch(() => false);
            
            if (visible) {
                console.log(`🔓 检测到滑块，尝试处理...`);
                // 简化处理：直接通过随机拖动尝试
                const box = await slider.boundingBox();
                if (box) {
                    const distance = box.width - 40; // 拖动距离
                    await page.mouse.move(box.x + 20, box.y + box.height / 2);
                    await page.mouse.down();
                    
                    // 模拟人类拖动
                    for (let i = 0; i < 10; i++) {
                        const progress = (i + 1) / 10;
                        const x = box.x + 20 + distance * progress + Math.random() * 5 - 2.5;
                        const y = box.y + box.height / 2 + Math.random() * 6 - 3;
                        await page.mouse.move(x, y);
                        await randomDelay(50, 100);
                    }
                    
                    await page.mouse.up();
                    await randomDelay(1000, 2000);
                    console.log(`✅ 滑块处理完成`);
                }
                return true;
            }
        } catch (e) {
            // 继续尝试下一个选择器
        }
    }
    
    return false;
}

// ==================== 支付流程 ====================

async function runPaymentFlow(channel, page, paypalUrl, billing) {
    console.log('\n========== 开始 PayPal 支付流程 ==========');
    console.log(`PayPal URL: ${paypalUrl.substring(0, 80)}...`);
    console.log(`账单信息: ${billing.name}, ${billing.address}, ${billing.city}, ${billing.state} ${billing.zip}`);
    
    // 1. 打开 PayPal 支付页面
    console.log('\n[步骤 1] 打开 Stripe Hosted Checkout 页面...');
    await page.goto(paypalUrl, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await randomDelay(2000, 4000);
    
    // 检查金额
    console.log('\n[步骤 2] 检查支付金额...');
    const amountText = await page.evaluate(() => {
        const els = document.querySelectorAll('[class*="amount"], [class*="price"], [class*="total"]');
        for (const el of els) {
            const text = el.textContent.trim();
            if (/\$?[\d,]+\.?\d*/.test(text)) {
                return text;
            }
        }
        return null;
    }).catch(() => null);
    
    if (amountText) {
        console.log(`💰 检测到金额: ${amountText}`);
    } else {
        console.log(`💰 未检测到金额（可能是 0 元订单）`);
    }
    
    await randomDelay(1000, 2000);
    
    // 2. 选择 PayPal 支付方式
    console.log('\n[步骤 3] 选择 PayPal 支付方式...');
    
    const paypalSelectors = [
        'input[type="radio"][value="paypal"]',
        'button[aria-label*="PayPal"]',
        'button[aria-label*="paypal"]',
        '[class*="paypal"]',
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
            // 继续尝试
        }
    }
    
    if (!paypalSelected) {
        console.log('⚠️ 未找到 PayPal 选择器，尝试 JS 点击...');
        await page.evaluate(() => {
            const radios = document.querySelectorAll('input[type="radio"]');
            for (const r of radios) {
                if (r.value && r.value.toLowerCase().includes('paypal')) {
                    r.click();
                    return true;
                }
            }
            return false;
        });
        await randomDelay(500, 1000);
    }
    
    // 3. 填写 Stripe 账单表单
    console.log('\n[步骤 4] 填写 Stripe 账单表单...');
    
    // 选择国家
    const countrySelectors = ['select[name="countryCode"]', 'select[name="country"]', '#countryCode'];
    for (const sel of countrySelectors) {
        try {
            const el = page.locator(sel).first();
            if (await el.isVisible({ timeout: 1000 }).catch(() => false)) {
                await el.selectOption('US');
                console.log(`✅ 已选择国家: US`);
                await randomDelay(500, 1000);
                break;
            }
        } catch (e) {}
    }
    
    // 填写地址
    const addressSelectors = ['#billingAddressLine1', 'input[name="billingAddressLine1"]'];
    for (const sel of addressSelectors) {
        try {
            const el = page.locator(sel).first();
            if (await el.isVisible({ timeout: 1000 }).catch(() => false)) {
                await el.fill(billing.address);
                console.log(`✅ 已填写地址: ${billing.address}`);
                await randomDelay(300, 600);
                break;
            }
        } catch (e) {}
    }
    
    // 填写姓名
    const nameSelectors = ['#billingName', 'input[name="billingName"]'];
    for (const sel of nameSelectors) {
        try {
            const el = page.locator(sel).first();
            if (await el.isVisible({ timeout: 1000 }).catch(() => false)) {
                await el.fill(billing.name);
                console.log(`✅ 已填写姓名: ${billing.name}`);
                await randomDelay(300, 600);
                break;
            }
        } catch (e) {}
    }
    
    // 填写城市/邮编
    const citySelectors = ['#billingPostalCode', 'input[name="billingPostalCode"]', '#billingLocality'];
    for (const sel of citySelectors) {
        try {
            const el = page.locator(sel).first();
            if (await el.isVisible({ timeout: 1000 }).catch(() => false)) {
                if (sel.includes('PostalCode') || sel.includes('Locality')) {
                    await el.fill(sel.includes('PostalCode') ? billing.zip : billing.city);
                    console.log(`✅ 已填写: ${sel}`);
                }
                await randomDelay(300, 600);
            }
        } catch (e) {}
    }
    
    await randomDelay(500, 1000);
    
    // 4. 勾选协议并提交
    console.log('\n[步骤 5] 勾选协议并提交...');
    
    const checkboxSelectors = [
        '#termsOfServiceConsentCheckbox',
        '[class*="Checkbox"] input[type="checkbox"]',
        'input[type="checkbox"]'
    ];
    
    for (const sel of checkboxSelectors) {
        try {
            const el = page.locator(sel).first();
            if (await el.isVisible({ timeout: 1000 }).catch(() => false)) {
                await el.check({ force: true });
                console.log(`✅ 已勾选协议`);
                await randomDelay(300, 600);
                break;
            }
        } catch (e) {}
    }
    
    // 点击提交按钮
    const submitSelectors = [
        'button[type="submit"]',
        'button.SubmitButton',
        'button:has-text("Submit")'
    ];
    
    for (const sel of submitSelectors) {
        try {
            const el = page.locator(sel).first();
            if (await el.isVisible({ timeout: 1000 }).catch(() => false)) {
                console.log(`✅ 点击提交按钮`);
                await el.click({ force: true });
                await randomDelay(500, 1000);
                break;
            }
        } catch (e) {}
    }
    
    // 5. 等待跳转到 PayPal
    console.log('\n[步骤 6] 等待跳转到 PayPal...');
    await randomDelay(6000, 8000); // 等待 Stripe 处理
    
    // 检查 URL 变化
    let currentUrl = page.url();
    console.log(`📍 当前 URL: ${currentUrl}`);
    
    // 保存当前状态
    await saveDebugInfo(page, 'stripe_submitted', { url: currentUrl, step: 'stripe_submitted' });
    
    // 检查错误
    const error = await checkCriticalErrors(page);
    if (error.error) {
        console.log(`⚠️ 检测到错误: ${error.message}`);
        await saveDebugInfo(page, 'error_detected', error);
    }
    
    // 如果还在 Stripe 页面，等待更长时间
    if (currentUrl.includes('pay.openai.com') && !currentUrl.includes('paypal.com')) {
        console.log('⏳ 仍在等待 PayPal 跳转...');
        for (let i = 0; i < 30; i++) {
            await randomDelay(1000, 2000);
            currentUrl = page.url();
            if (currentUrl.includes('paypal.com')) {
                console.log(`✅ 已跳转到 PayPal: ${currentUrl}`);
                break;
            }
            if (i % 5 === 0) {
                console.log(`⏳ 等待中... (${i + 1}/30)`);
            }
        }
    }
    
    // 6. PayPal 账户创建
    console.log('\n[步骤 7] PayPal 账户创建流程...');
    
    // 等待 PayPal 页面加载
    await randomDelay(3000, 5000);
    await saveDebugInfo(page, 'paypal_page', { url: page.url() });
    
    // 点击 "Create an Account" 按钮
    const createBtnSelectors = [
        "button:has-text('Create an Account')",
        "button:has-text('Create an account')",
        '[aria-label*="Create an Account"]'
    ];
    
    for (const sel of createBtnSelectors) {
        try {
            const el = page.locator(sel).first();
            if (await el.isVisible({ timeout: 2000 }).catch(() => false)) {
                console.log(`✅ 点击创建账户按钮`);
                await el.click({ force: true });
                await randomDelay(2000, 4000);
                break;
            }
        } catch (e) {}
    }
    
    await saveDebugInfo(page, 'paypal_email_form', { url: page.url() });
    
    // 7. 填写 PayPal 邮箱
    console.log('\n[步骤 8] 填写 PayPal 邮箱...');
    const emailSelectors = ['#login_email', 'input[type="email"][name="email"]', 'input[autocomplete="email"]'];
    
    for (const sel of emailSelectors) {
        try {
            const el = page.locator(sel).first();
            if (await el.isVisible({ timeout: 2000 }).catch(() => false)) {
                await el.fill(billing.paypalEmail);
                console.log(`✅ 已填写 PayPal 邮箱: ${billing.paypalEmail}`);
                await randomDelay(300, 600);
                break;
            }
        } catch (e) {}
    }
    
    // 点击继续/下一步按钮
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
                console.log(`✅ 点击继续按钮`);
                await el.click({ force: true });
                await randomDelay(2000, 4000);
                break;
            }
        } catch (e) {}
    }
    
    await saveDebugInfo(page, 'paypal_card_form', { url: page.url() });
    
    // 8. 填写银行卡信息（将在后续步骤中处理）
    console.log('\n========== 暂停：等待用户手动完成支付 ==========');
    console.log('💡 浏览器将保持打开状态，您可以手动完成支付流程');
    console.log(`📍 当前 URL: ${page.url()}`);
    
    return { success: true, url: page.url() };
}

// ==================== 主函数 ====================

async function main() {
    console.log('='.repeat(60));
    console.log('PayPal 支付流程测试');
    console.log('='.repeat(60));
    
    // 1. 获取 Checkout Session
    const session = await getCheckoutSession();
    
    if (!session || !session.paypal_url) {
        console.error('❌ 没有找到有效的 Checkout Session');
        process.exit(1);
    }
    
    const paypalUrl = session.paypal_url;
    
    // 2. 生成账单信息
    const billing = generateRandomBilling();
    console.log('\n========== 测试配置 ==========');
    console.log(`PayPal 邮箱: ${billing.paypalEmail}`);
    console.log(`姓名: ${billing.name}`);
    console.log(`地址: ${billing.address}, ${billing.city}, ${billing.state} ${billing.zip}`);
    
    // 3. 打开浏览器
    console.log('\n[初始化] 打开 BitBrowser...');
    
    let channel = null;
    try {
        channel = await BrowserChannel.open({
            proxy: true,
            scope: 'paypal',
            startUrl: '',
            verifyProxy: false
        });
        
        const page = await channel.getPage();
        console.log('✅ BitBrowser 已打开');
        
        // 4. 运行支付流程
        const result = await runPaymentFlow(channel, page, paypalUrl, billing);
        
        console.log('\n========== 流程暂停 ==========');
        console.log('💡 浏览器保持打开，请手动完成支付');
        console.log('💡 完成后请告诉我支付结果，我会帮您判断是否成功');
        console.log('💡 按 Ctrl+C 可以终止测试');
        
        // 保持运行
        await new Promise(() => {});
        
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
