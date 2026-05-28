# ChatGPT Plus PayPal 长链接获取流程文档

## 概述

本文档详细说明如何通过 ChatGPT 登录后，在浏览器上下文中调用 `/backend-api/payments/checkout` 接口生成 Stripe Hosted 模式的 PayPal 支付长链接。

---

## 技术栈

| 组件 | 说明 |
|------|------|
| **Playwright** | 浏览器自动化框架，用于控制 Chrome 浏览器 |
| **BitBrowser API** | 反指纹浏览器控制服务 |
| **wremail Email API** | 临时邮箱验证码接收服务 |
| **Node.js** | 后端运行环境 |

---

## 完整流程

```
┌─────────────────────────────────────────────────────────────┐
│ Step 1: 打开浏览器                                          │
│   └─ BrowserChannel.open() → 启动 BitBrowser Chrome       │
├─────────────────────────────────────────────────────────────┤
│ Step 2: 导航到登录页                                        │
│   └─ page.goto('https://chatgpt.com/auth/login')          │
├─────────────────────────────────────────────────────────────┤
│ Step 3: 输入邮箱                                            │
│   └─ clearAndType(page, 'input[type="email"]', email)     │
├─────────────────────────────────────────────────────────────┤
│ Step 4: 验证码流程                                          │
│   ├─ fetchCode() → wremail API 获取验证码               │
│   └─ submitOtp() → 提交验证码                             │
├─────────────────────────────────────────────────────────────┤
│ Step 5: 等待登录成功                                        │
│   └─ 等待 URL 变为 https://chatgpt.com/                   │
├─────────────────────────────────────────────────────────────┤
│ Step 6: 获取 Session 数据                                    │
│   └─ 新标签页打开 /api/auth/session → 获取 accessToken    │
├─────────────────────────────────────────────────────────────┤
│ Step 7: 创建 Checkout Session                               │
│   └─ POST /backend-api/payments/checkout                  │
├─────────────────────────────────────────────────────────────┤
│ Step 8: 提取 PayPal 长链接                                  │
│   └─ 解析 response.url → pay.openai.com/c/pay/{id}#     │
└─────────────────────────────────────────────────────────────┘
```

---

## 关键接口

### 1. 登录接口

**URL**: `https://chatgpt.com/auth/login`

**邮箱输入框选择器**:
```javascript
'input[type="email"]'
'input[name="email"]'
'input[placeholder*="email" i]'
```

### 2. 验证码输入框选择器

```javascript
'input[autocomplete="one-time-code"]'
'input[inputmode="numeric"]'
'input[name="code"]'
'input[type="tel"]'
```

### 3. 获取 Session 数据

**URL**: `https://chatgpt.com/api/auth/session`

**返回数据结构**:
```json
{
  "user": {
    "id": "user-xxx",
    "name": "User Name",
    "email": "user@example.com"
  },
  "account": {
    "id": "uuid",
    "planType": "free"
  },
  "accessToken": "eyJhbGciOiJSUzI1NiIs...",
  "sessionToken": "eyJhbGciOiJkaXIi...",
  "expires": "2026-08-20T18:46:33.205Z"
}
```

### 4. 创建 Checkout Session（核心接口）

**URL**: `https://chatgpt.com/backend-api/payments/checkout`

**Method**: `POST`

**请求头**:
```
Content-Type: application/json
Accept: application/json
Origin: https://chatgpt.com
Referer: https://chatgpt.com/
Authorization: Bearer {accessToken}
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

**重要**: `billing_details.country` 必须为 `"US"` 才能生成 hosted 模式长链接。

**成功响应 (HTTP 200)**:
```json
{
  "tag": "hosted_checkout_session",
  "checkout_session_id": "cs_live_a1mJF3ROkNJ3WrYVEXZ2WvhCK8m7QXG7m1nHlaVjKjqFW9SvE2yQ3884EU",
  "publishable_key": "pk_live_51HOrSwC6h1nxGoI3...",
  "processor_entity": "openai_llc",
  "checkout_ui_mode": "hosted",
  "url": "https://pay.openai.com/c/pay/cs_live_a1mJF3ROkNJ3WrYVEXZ2WvhCK8m7QXG7m1nHlaVjKjqFW9SvE2yQ3884EU#fidnandhYHdWcXxpYCc%2FJ2FgY2RwaXEnKSdpamZkaWAnPydgaycp...",
  "client_secret": "cs_live_a1mJF3ROkNJ3WrYVEXZ2WvhCK8m7QXG7m1nHlaVjKjqFW9SvE2yQ3884EU_secret_fidnandhYHdWcXxpYCc%2FJ2Fg...",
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

## PayPal 长链接格式

**Hosted 模式 (美国账号)**:
```
https://pay.openai.com/c/pay/{checkout_session_id}#{fragment}
```

**示例**:
```
https://pay.openai.com/c/pay/cs_live_a1q5RqDI0XgQ9XuzrAb7tmOBNd2p0johEMaglOjIr9dQ2bAypzSjBVb50v#fidnandhYHdWcXxpYCc%2FJ2FgY2RwaXEnKSdpamZkaWAnPydgaycpJ3ZwZ3Zmd2x1cWxqa1BrbHRwYGtgdnZAa2RnaWBhJz9jZGl2YCknYnBkZmRoamlgU2R3bGRrcSc%2FJ2Zqa3F3amknKSdkdWxOYHwnPyd1blppbHNgWjA0TUp3VnJGM200a31Cakw2aVFEYldvXFN3fzFhUDZjU0pkZ3xGZk5XNnVnQE9icEZTRGl0Rn1hfUZQc2pXbTRdUnJXZGZTbGpzUDZuSU5zdW5vbTJMdG5SNTVsXVR2b2o2aycpJ2N3amhWYHdzYHcnP3F3cGApJ2dkZm5id2pwa2FGamlqdyc%2FJyZjY2NjY2MnKSdpZHxqcHFRfHVgJz8ndmxrYmlgWmxxYGgnKSdga2RnaWBVaWRmYG1qaWFgd3YnP3F3cGB4JSUl
```

---

## 地区注入 (Region Injection)

### billing_details.country 参数

| 国家代码 | 货币 | UI 模式 | 链接类型 |
|---------|------|---------|---------|
| `US` | USD | hosted | 长链接 (pay.openai.com) |
| `GB` | GBP | hosted/custom | 长链接 |
| `DE` | EUR | custom | 短链接 (chatgpt.com/checkout/) |
| `FR` | EUR | custom | 短链接 |
| `IE` | EUR | custom | 短链接 |
| `JP` | JPY | hosted/custom | 长链接 |

**重要**: 只有 `processor_entity` 为 `openai_llc`（美国实体）时，才会返回 hosted 模式长链接。

---

## 错误处理

| HTTP 状态 | 错误类型 | 原因 |
|-----------|---------|------|
| `400` | not_eligible | 账号无升级权限 |
| `401` | Unauthorized | Token 过期或无效 |
| `403` | Cloudflare Block | 直接用 axios 请求被拦截 |
| `200` + `url: null` | EU 账号 | Custom 模式无长链接 |

---

## 代码文件

| 文件 | 作用 |
|------|------|
| `gpt-pay.js` | 核心模块：登录 + Session + Checkout |
| `gpt-login.js` | 登录模块 |
| `gpt-payment.js` | 支付链接生成模块 |
| `browser-channel.js` | 浏览器控制模块 |
| `wremail-module.js` | 邮箱验证码模块 |

---

## 使用示例

```javascript
const { runLoginAndCheckout } = require('./gpt-pay');

// 从数据库获取邮箱后调用
const result = await runLoginAndCheckout(email, {
    emailCredentials: { client_id, refresh_token },
    password: ''
});

if (result.success) {
    console.log('PayPal URL:', result.checkout.url);
}
```

---

## 注意事项

1. **必须使用 Playwright 浏览器上下文**: 直接用 axios 请求会被 Cloudflare 拦截返回 403
2. **Bearer Token 必须有效**: 在请求头中携带从 `/api/auth/session` 获取的 accessToken
3. **Country 必须为 US**: 才能触发 hosted 模式生成 pay.openai.com 长链接
4. **每次 Session 只能用一次**: Stripe session 有效期约 30 分钟
5. **Fragment 不可复用**: 每次都要重新调用 API 获取新的 session
