# BitBrowser Module

指纹浏览器集成模块，提供统一的浏览器管理接口。

## 目录结构

```
bitbrowser-module/
├── index.js           # 核心模块 - BitBrowser API 和窗口管理
├── browser-channel.js # 统一通道 - 高级封装，支持代理管理
├── example.js        # 使用示例
├── test.js           # 测试文件
└── README.md         # 本文档
```

## 快速开始

### 安装依赖

```bash
npm install axios playwright
```

### 基本使用

```javascript
// 使用 BrowserChannel（推荐）
const { BrowserChannel } = require('./bitbrowser-module/browser-channel');

const channel = await BrowserChannel.open({
    startUrl: 'https://chatgpt.com'
});

const page = await channel.getPage();
await page.goto('https://chatgpt.com');

await channel.close();
```

### 使用 withChannel 自动清理

```javascript
const { BrowserChannel } = require('./bitbrowser-module/browser-channel');

await BrowserChannel.withChannel({
    startUrl: 'https://chatgpt.com'
}, async (channel) => {
    const page = await channel.getPage();
    await page.goto('https://chatgpt.com');
    // 退出时自动关闭浏览器
});
```

### 直接使用 BitBrowser API

```javascript
const bitbrowser = require('./bitbrowser-module');

// 打开浏览器
const { browser, windowId } = await bitbrowser.openBrowser();

// 获取页面
const page = await browser.newPage();
await page.goto('https://example.com');

// 关闭浏览器
await browser.close();
```

## API 参考

### BrowserChannel（browser-channel.js）

#### BrowserChannel.open(options)

打开浏览器通道。

**选项：**

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `proxy` | boolean | `false` | 是否使用代理 |
| `proxyUrl` | string | `''` | 自定义代理 URL |
| `region` | string | `'US'` | 代理地区：US/JP/UK |
| `scope` | string | `'openai'` | 代理作用域 |
| `startUrl` | string | `''` | 启动时打开的 URL |
| `platform` | string | `'https://chatgpt.com'` | 平台标识 |
| `verifyProxy` | boolean | `true` | 是否验证代理 IP |

**示例：**

```javascript
// 无代理
const channel = await BrowserChannel.open();

// 使用代理
const channel = await BrowserChannel.open({
    proxy: true,
    region: 'US'
});

// 自定义代理
const channel = await BrowserChannel.open({
    proxyUrl: 'socks5://127.0.0.1:1080'
});
```

#### BrowserChannel.withChannel(options, callback)

自动清理的通道使用模式。

```javascript
await BrowserChannel.withChannel({
    startUrl: 'https://chatgpt.com'
}, async (channel) => {
    const page = await channel.getPage();
    await page.goto('https://chatgpt.com');
});
```

#### channel.getPage()

获取页面对象。

```javascript
const page = await channel.getPage();
```

#### channel.screenshot(filename, options)

保存截图。

```javascript
await channel.screenshot('my-screenshot.png');
```

#### channel.close()

关闭通道。

```javascript
await channel.close();
```

### BitBrowser API（index.js）

#### bitbrowser.openBrowser(proxyUrl, options)

打开浏览器。

```javascript
const { browser, windowId } = await bitbrowser.openBrowser('socks5://127.0.0.1:1080', {
    startUrl: 'https://example.com'
});
```

#### bitbrowser.parseProxy(proxyUrl)

解析代理 URL。

```javascript
const proxyFields = bitbrowser.parseProxy('socks5://user:pass@127.0.0.1:1080');
// 返回: { proxyMethod: 2, proxyType: 'socks5', host: '127.0.0.1', port: 1080, ... }
```

#### bitbrowser.refreshFingerprint(windowId)

刷新浏览器指纹。

```javascript
await bitbrowser.refreshFingerprint(windowId);
```

#### bitbrowser.clearCache(windowId)

清理浏览器缓存。

```javascript
await bitbrowser.clearCache(windowId);
```

#### bitbrowser.clearCookies(windowId)

清理浏览器 Cookies。

```javascript
await bitbrowser.clearCookies(windowId);
```

#### bitbrowser.resetBrowser(browser, page, windowId)

一站式重置浏览器（指纹 + Cookies + 缓存 + 页面）。

```javascript
await bitbrowser.resetBrowser(browser, page, windowId);
```

#### bitbrowser.listWindows()

列出所有窗口。

```javascript
const windows = await bitbrowser.listWindows();
console.log('窗口数:', windows.length);
```

#### bitbrowser.batchRefreshFingerprints(windowIds)

批量刷新指纹。

```javascript
const windowIds = ['id1', 'id2', 'id3'];
await bitbrowser.batchRefreshFingerprints(windowIds);
```

## 环境变量

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `BITBROWSER_API_URL` | `http://127.0.0.1:54345` | BitBrowser API 地址 |
| `BROWSER_PROVIDER` | `bitbrowser` | 浏览器提供商 |
| `BITBROWSER_GROUP_ID` | `''` | 窗口分组 ID |
| `WORKER_ID` | `''` | Worker ID |
| `BITBROWSER_POOL_SIZE` | `20` | 窗口池大小 |
| `HEADFUL` | `'0'` | 是否显示浏览器窗口 |

## 代理格式

支持以下代理格式：

```
127.0.0.1:1080
socks5://127.0.0.1:1080
http://127.0.0.1:8080
socks5://user:pass@127.0.0.1:1080
http://user:pass@127.0.0.1:8080
```

## 从旧项目迁移

如果之前使用 `require('./browser-channel')`，请改为：

```javascript
// 旧
const { BrowserChannel } = require('./browser-channel');

// 新
const { BrowserChannel } = require('./bitbrowser-module/browser-channel');
```

如果之前使用 `require('./bitbrowser-module')`，请改为：

```javascript
// 旧
const bitbrowser = require('./bitbrowser-module');

// 新
const bitbrowser = require('./bitbrowser-module');
```
