# ChatGPT Plus PayPal 长链接获取流程 - Agent 详细文档

## 目录

1. [技术栈](#技术栈)
2. [完整流程图](#完整流程图)
3. [核心接口详解](#核心接口详解)
4. [代码实现](#代码实现)
5. [请求示例](#请求示例)
6. [响应解析](#响应解析)
7. [错误处理](#错误处理)
8. [地区注入](#地区注入)
9. [关键源码](#关键源码)

---

## 技术栈

| 组件 | 版本 | 用途 |
|------|------|------|
| Node.js | 18+ | 后端运行环境 |
| Playwright | ^1.40+ | 浏览器自动化控制 |
| BitBrowser API | - | 反指纹浏览器管理 |
| wremail Email API | - | 临时邮箱验证码接收 |
| axios | ^1.6+ | HTTP 请求库 |
| mysql2 | ^3.6+ | MySQL 数据库连接 |

### 依赖安装

```bash
npm install playwright axios mysql2 dotenv
```

---

## 完整流程图

```
1. BrowserChannel.open()
   └─> 启动 BitBrowser Chrome，返回 page 对象

2. page.goto('https://chatgpt.com/auth/login')
   └─> 导航到登录页

3. 输入邮箱
   └─> page.fill('input[type="email"]', email)
   └─> page.click('button[type="submit"]')

4. 获取验证码
   └─> wremail Email API 轮询获取
   └─> 输入验证码后提交

5. 等待登录成功
   └─> 轮询检查 page.url() 是否变为 https://chatgpt.com/

6. 获取 Session 数据
   └─> 新标签页打开 https://chatgpt.com/api/auth/session
   └─> 解析 JSON 响应，提取 accessToken

7. 创建 Checkout Session
   └─> page.request.post('https://chatgpt.com/backend-api/payments/checkout')
   └─> 携带 accessToken 和 billing_details.country: "US"

8. 解析 PayPal 长链接
   └─> response.url 包含完整长链接
   └─> 或从 client_secret 提取 fragment 构造
```

---

## 核心接口详解

### 1. 获取 Session 接口

**接口**: `GET https://chatgpt.com/api/auth/session`

**用途**: 获取当前登录用户的 accessToken 和用户信息

**请求方式**: 在已登录的浏览器上下文中新标签页打开

**响应示例**:
```json
{
  "WARNING_BANNER": "!!!!!!!!!!!!!!!!!!!! DO NOT SHARE...",
  "user": {
    "id": "user-0DRLlloMKpzNYjG2bnwRbw5L",
    "name": "John Doe",
    "email": "user@gmail.com",
    "picture": "https://lh3.googleusercontent.com/...",
    "idp": "google-oauth2",
    "iat": 1778181312,
    "mfa": false
  },
  "expires": "2026-08-20T17:54:25.575Z",
  "account": {
    "id": "ae6dd9c3-3fd6-474a-8835-31cd599a3a08",
    "planType": "plus",
    "structure": "personal"
  },
  "accessToken": "eyJhbGciOiJSUzI1NiIsImtpZCI6IjE5MzQ0ZTY1...",
  "authProvider": "openai",
  "sessionToken": "eyJhbGciOiJkaXIiLCJlbmMiOiJBMjU2R0NNIn0..1uXMmfyaC..."
}
```

### 2. 创建 Checkout Session 接口

**接口**: `POST https://chatgpt.com/backend-api/payments/checkout`

**用途**: 创建 Stripe Checkout Session，获取 PayPal 支付链接

**关键要求**:
- 必须使用 Playwright 的 `page.request` 发送（携带浏览器 cookies）
- 必须携带 `Authorization: Bearer {accessToken}`
- `billing_details.country` 必须为 `"US"` 才能生成 hosted 模式长链接

**请求头**:
```http
POST /backend-api/payments/checkout HTTP/1.1
Host: chatgpt.com
Content-Type: application/json
Accept: application/json
Origin: https://chatgpt.com
Referer: https://chatgpt.com/
Authorization: Bearer eyJhbGciOiJSUzI1NiIsImtpZCI6IjE5MzQ0ZTY1...
```

**请求体**:
```json
{
  "entry_point": "all_plans_pricing_modal",
  "plan_name": "chatgptplusplan",
  "billing_details": {
    "country": "US",
    "currency": "USD"
  },
  "promo_campaign": {
    "promo_campaign_id": "plus-1-month-free",
    "is_coupon_from_query_param": false
  },
  "check_card_proxy": true
}
```

**请求体字段说明**:

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| entry_point | string | 是 | 入口点，固定值 |
| plan_name | string | 是 | 计划名称，固定 `chatgptplusplan` |
| billing_details.country | string | 是 | 账单国家，必须 `US` |
| billing_details.currency | string | 是 | 货币代码，`US` 对应 `USD` |
| promo_campaign.promo_campaign_id | string | 是 | 促销活动 ID |
| promo_campaign.is_coupon_from_query_param | boolean | 是 | 固定 `false` |
| check_card_proxy | boolean | 是 | 固定 `true` |

**成功响应 (HTTP 200)**:
```json
{
  "tag": "hosted_checkout_session",
  "checkout_session_id": "cs_live_a1q5RqDI0XgQ9XuzrAb7tmOBNd2p0johEMaglOjIr9dQ2bAypzSjBVb50v",
  "publishable_key": "pk_live_51HOrSwC6h1nxGoI3lTAgRjYVrz4dU3fVOabyCcKR3pbEJguCVAlqCxdxCUvoRh1XWwRacViovU3kLKvpkjh7IqkW00iXQsjo3n",
  "processor_entity": "openai_llc",
  "checkout_ui_mode": "hosted",
  "automatic_tax_enabled": true,
  "url": "https://pay.openai.com/c/pay/cs_live_a1q5RqDI0XgQ9XuzrAb7tmOBNd2p0johEMaglOjIr9dQ2bAypzSjBVb50v#fidnandhYHdWcXxpYCc%2FJ2FgY2RwaXEnKSdpamZkaWAnPydgaycpJ3ZwZ3Zmd2x1cWxqa1BrbHRwYGtgdnZAa2RnaWBhJz9jZGl2YCknYnBkZmRoamlgU2R3bGRrcSc%2FJ2Zqa3F3amknKSdkdWxOYHwnP3F3cGApJ2dkZm5id2pwa2FGamlqdyc%2FJyZjY2NjY2MnKSdpZHxqcHFRfHVgJz8ndmxrYmlgWmxxYGgnKSdga2RnaWBVaWRmYG1qaWFgd3YnP3F3cGB4JSUl",
  "client_secret": "cs_live_a1q5RqDI0XgQ9XuzrAb7tmOBNd2p0johEMaglOjIr9dQ2bAypzSjBVb50v_secret_fidnandhYHdWcXxpYCc%2FJ2FgY2RwaXEnKSdpamZkaWAnPydgaycpJ3ZwZ3Zmd2x1cWxqa1BrbHRwYGtgdnZAa2RnaWBhJz9jZGl2YCknYnBkZmRoamlgU2R3bGRrcSc%2FJ2Zqa3F3amknKSdkdWxOYHwnP3F3cGAp...",
  "status": "open",
  "payment_status": "unpaid",
  "checkout_provider": "stripe",
  "billing_details": {
    "country": "US",
    "currency": "USD"
  }
}
```

---

## 代码实现

### 核心函数: 创建 Checkout Session

```javascript
async function createCheckoutSession(page, accessToken) {
    console.log('[Checkout] 创建 Checkout Session...');
    
    try {
        // 使用 page.request 发送请求（自动携带浏览器 cookies）
        const response = await page.request.post(
            'https://chatgpt.com/backend-api/payments/checkout',
            {
                data: {
                    entry_point: 'all_plans_pricing_modal',
                    plan_name: 'chatgptplusplan',
                    billing_details: {
                        country: 'US',
                        currency: 'USD'
                    },
                    promo_campaign: {
                        promo_campaign_id: 'plus-1-month-free',
                        is_coupon_from_query_param: false
                    },
                    check_card_proxy: true
                },
                headers: {
                    'Content-Type': 'application/json',
                    'Accept': 'application/json',
                    'Origin': 'https://chatgpt.com',
                    'Referer': 'https://chatgpt.com/',
                    'Authorization': `Bearer ${accessToken}`
                }
            }
        );
        
        console.log('[Checkout] HTTP 状态:', response.status());
        
        if (response.status() !== 200) {
            const body = await response.text();
            console.error('[Checkout] 请求失败:', body.substring(0, 500));
            return null;
        }
        
        const data = await response.json();
        
        console.log('[Checkout] ✅ 创建成功!');
        console.log(`[Checkout] Session ID: ${data.checkout_session_id}`);
        console.log(`[Checkout] UI Mode: ${data.checkout_ui_mode}`);
        console.log(`[Checkout] Processor: ${data.processor_entity}`);
        
        // 提取支付链接
        let paypalUrl = '';
        
        if (data.url && data.url.includes('#')) {
            // Hosted 模式：直接使用返回的 URL
            paypalUrl = data.url;
            console.log('[Checkout] ✅ Hosted 模式 (PayPal 长链接)');
        } else if (data.client_secret) {
            // 从 client_secret 提取 fragment
            const fragment = extractFragmentFromClientSecret(
                data.client_secret, 
                data.checkout_session_id
            );
            if (fragment) {
                paypalUrl = `https://pay.openai.com/c/pay/${data.checkout_session_id}${fragment}`;
                console.log('[Checkout] ✅ 从 client_secret 构造长链接');
            }
        }
        
        if (!paypalUrl) {
            // Custom 模式：使用短链接
            paypalUrl = `https://chatgpt.com/checkout/${data.processor_entity}/${data.checkout_session_id}`;
            console.log('[Checkout] ⚠️ Custom 模式 (短链接)');
        }
        
        return {
            checkout_session_id: data.checkout_session_id,
            url: paypalUrl,
            ui_mode: data.checkout_ui_mode,
            processor_entity: data.processor_entity,
            payment_status: data.payment_status
        };
        
    } catch (error) {
        console.error('[Checkout] 创建失败:', error.message);
        return null;
    }
}
```

### 辅助函数: 从 client_secret 提取 fragment

```javascript
function extractFragmentFromClientSecret(clientSecret, sessionId) {
    if (!clientSecret || !sessionId) return '';
    
    // 格式: {session_id}_secret_{fragment}
    const marker = `${sessionId}_secret_`;
    const idx = clientSecret.indexOf(marker);
    
    if (idx < 0) return '';
    
    const fragEncoded = clientSecret.slice(idx + marker.length);
    return fragEncoded ? `#${fragEncoded}` : '';
}
```

---

## 请求示例

### 使用 Playwright (正确方式)

```javascript
const { chromium } = require('playwright');

(async () => {
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext();
    const page = await context.newPage();
    
    // 1. 登录后获取 accessToken
    const sessionPage = await context.newPage();
    await sessionPage.goto('https://chatgpt.com/api/auth/session');
    await sessionPage.waitForTimeout(2000);
    const sessionData = JSON.parse(await sessionPage.evaluate(() => document.body.innerText));
    const accessToken = sessionData.accessToken;
    
    // 2. 创建 Checkout Session
    const response = await page.request.post(
        'https://chatgpt.com/backend-api/payments/checkout',
        {
            data: {
                entry_point: 'all_plans_pricing_modal',
                plan_name: 'chatgptplusplan',
                billing_details: {
                    country: 'US',
                    currency: 'USD'
                },
                promo_campaign: {
                    promo_campaign_id: 'plus-1-month-free',
                    is_coupon_from_query_param: false
                },
                check_card_proxy: true
            },
            headers: {
                'Authorization': `Bearer ${accessToken}`,
                'Content-Type': 'application/json'
            }
        }
    );
    
    const data = await response.json();
    console.log('PayPal URL:', data.url);
    
    await browser.close();
})();
```

### 使用 axios (错误方式 - 会返回 403)

```javascript
// ❌ 这种方式会被 Cloudflare 拦截
const axios = require('axios');

const response = await axios.post(
    'https://chatgpt.com/backend-api/payments/checkout',
    { ... },
    {
        headers: {
            'Authorization': `Bearer ${accessToken}`
        }
    }
);
// 响应: 403 Forbidden (Cloudflare)
```

---

## 响应解析

### Hosted 模式 (美国账号)

```javascript
// response.url 已包含完整长链接
const paypalUrl = data.url;
// 格式: https://pay.openai.com/c/pay/cs_live_xxx#fidnandhYHdWc...
```

### 从 client_secret 提取

```javascript
// client_secret 格式: {session_id}_secret_{url_encoded_fragment}
// 例如: cs_live_xxx_secret_fidnandhYHdWcXxpYCc%2FJ2Fg...

function extractFragment(clientSecret, sessionId) {
    const marker = `${sessionId}_secret_`;
    const idx = clientSecret.indexOf(marker);
    if (idx < 0) return '';
    
    const frag = clientSecret.slice(idx + marker.length);
    return `#${frag}`;
}

// 使用
const fragment = extractFragment(data.client_secret, data.checkout_session_id);
const paypalUrl = `https://pay.openai.com/c/pay/${data.checkout_session_id}${fragment}`;
```

### Custom 模式 (EU 账号)

```javascript
// EU 账号 (openai_ie) 不返回 hosted 链接
// 需要使用短链接格式

const paypalUrl = `https://chatgpt.com/checkout/${data.processor_entity}/${data.checkout_session_id}`;
// 例如: https://chatgpt.com/checkout/openai_ie/cs_live_xxx
```

---

## 错误处理

| HTTP 状态码 | 错误信息 | 原因 | 解决方案 |
|-------------|----------|------|----------|
| `400` | `{"detail":{"message":"not_eligible"}}` | 账号无升级权限 | 跳过该账号 |
| `401` | `{"detail":{"message":"Unauthorized"}}` | Token 过期 | 重新登录获取 Token |
| `403` | `<html>...Cloudflare...` | 直接用 axios 请求 | 必须用 Playwright |
| `200` | `"url": null` | EU 账号 custom 模式 | 使用短链接 |

### 完整错误处理示例

```javascript
async function createCheckoutSession(page, accessToken) {
    try {
        const response = await page.request.post(
            'https://chatgpt.com/backend-api/payments/checkout',
            {
                data: { ... },
                headers: { 'Authorization': `Bearer ${accessToken}` }
            }
        );
        
        if (response.status() === 401) {
            throw new Error('Token 过期，需要重新登录');
        }
        
        if (response.status() === 400) {
            const data = await response.json();
            if (data.detail?.message === 'not_eligible') {
                throw new Error('账号无升级权限');
            }
            throw new Error(`Bad Request: ${JSON.stringify(data)}`);
        }
        
        if (response.status() !== 200) {
            throw new Error(`HTTP ${response.status()}`);
        }
        
        const data = await response.json();
        
        // 解析响应...
        
    } catch (error) {
        console.error('[Checkout] 错误:', error.message);
        return null;
    }
}
```

---

## 地区注入

### billing_details.country 参数影响

| country | currency | processor_entity | checkout_ui_mode | 链接类型 |
|---------|----------|------------------|-----------------|---------|
| `US` | USD | openai_llc | hosted | 长链接 |
| `GB` | GBP | openai_llc | hosted | 长链接 |
| `DE` | EUR | openai_ie | custom | 短链接 |
| `FR` | EUR | openai_ie | custom | 短链接 |
| `IE` | EUR | openai_ie | custom | 短链接 |
| `JP` | JPY | openai_llc | hosted | 长链接 |

### 关键结论

- **只有 `processor_entity = "openai_llc"` (美国实体) 才返回 hosted 模式长链接**
- **EU 账号使用 `openai_ie` (爱尔兰实体)，返回 custom 模式**
- **`billing_details.country` 必须是 `"US"` 才能触发 hosted 模式**

---

## 关键源码

### gpt-pay.js (完整核心模块)

```javascript
/**
 * GPT 登录 + PayPal 长链接生成模块
 */

const path = require('path');
const fs = require('fs');
const { BrowserChannel } = require('./browser-channel');
const wremail = require('./wremail-module');
const db = require('./db');

// ============= PayPal 长链接生成 =============

function extractFragmentFromClientSecret(clientSecret, sessionId) {
    if (!clientSecret || !sessionId) return '';
    const marker = `${sessionId}_secret_`;
    const idx = clientSecret.indexOf(marker);
    if (idx < 0) return '';
    const fragEncoded = clientSecret.slice(idx + marker.length);
    return fragEncoded ? `#${fragEncoded}` : '';
}

async function createCheckoutSession(page, accessToken) {
    console.log('[Checkout] 创建 Checkout Session...');
    
    try {
        // 关键: 使用 page.request.post() 发送请求
        const response = await page.request.post(
            'https://chatgpt.com/backend-api/payments/checkout',
            {
                data: {
                    entry_point: 'all_plans_pricing_modal',
                    plan_name: 'chatgptplusplan',
                    billing_details: {
                        country: 'US',  // 必须是 US 才能生成 hosted 长链接
                        currency: 'USD'
                    },
                    promo_campaign: {
                        promo_campaign_id: 'plus-1-month-free',
                        is_coupon_from_query_param: false
                    },
                    check_card_proxy: true
                },
                headers: {
                    'Content-Type': 'application/json',
                    'Accept': 'application/json',
                    'Origin': 'https://chatgpt.com',
                    'Referer': 'https://chatgpt.com/',
                    'Authorization': `Bearer ${accessToken}`  // 必须携带 Bearer Token
                }
            }
        );
        
        if (response.status() !== 200) {
            const body = await response.text();
            console.error('[Checkout] 请求失败:', body.substring(0, 500));
            return null;
        }
        
        const data = await response.json();
        
        // 提取支付链接
        let paypalUrl = '';
        
        if (data.url && data.url.includes('#')) {
            // Hosted 模式：直接使用返回的 URL
            paypalUrl = data.url;
        } else if (data.client_secret) {
            // 从 client_secret 提取 fragment
            const fragment = extractFragmentFromClientSecret(
                data.client_secret, 
                data.checkout_session_id
            );
            if (fragment) {
                paypalUrl = `https://pay.openai.com/c/pay/${data.checkout_session_id}${fragment}`;
            }
        }
        
        if (!paypalUrl) {
            // Custom 模式：使用短链接
            paypalUrl = `https://chatgpt.com/checkout/${data.processor_entity}/${data.checkout_session_id}`;
        }
        
        return {
            checkout_session_id: data.checkout_session_id,
            url: paypalUrl,
            ui_mode: data.checkout_ui_mode,
            processor_entity: data.processor_entity,
            payment_status: data.payment_status
        };
        
    } catch (error) {
        console.error('[Checkout] 创建失败:', error.message);
        return null;
    }
}

// ============= 主流程 =============

async function runLoginAndCheckout(email, options = {}) {
    const { emailCredentials = {}, password = '', proxyUrl = '', region = 'US' } = options;
    
    let channel = null;
    let page = null;
    
    try {
        // 1. 打开浏览器
        channel = await BrowserChannel.open({
            proxyUrl: proxyUrl,
            region: region,
            scope: 'openai',
            startUrl: 'https://chatgpt.com/auth/login',
            verifyProxy: false
        });
        page = await channel.getPage();
        
        // 2. 登录流程...
        // 3. 获取 session 数据...
        // 4. 创建 Checkout Session
        const checkoutData = await createCheckoutSession(page, sessionData.accessToken);
        
        return { success: true, checkout: checkoutData };
        
    } finally {
        if (channel) await channel.close();
    }
}

module.exports = { runLoginAndCheckout };
```

---

## 测试命令

```bash
# 运行完整测试
node test-gpt-pay.js

# 查看导出结果
cat exports/*_complete.json
cat exports/*_paypal.txt
```

---

## 文档版本

- **版本**: 1.0.0
- **创建日期**: 2026-05-23
- **更新日期**: 2026-05-23
