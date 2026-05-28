/**
 * html-debug.js - HTML 变更追踪与快照模块
 *
 * 功能：
 * - 记录页面 HTML 的完整变化历史，支持增量 diff
 * - 关键操作节点自动快照（click/navigation/state-change）
 * - MutationObserver 持续监听 DOM 变化（可选）
 * - 人类可读的变更摘要：元素增/删/改、文本变化、属性变化
 * - 全部保存到 snapshots/html-debug/ 目录
 *
 * 使用方式：
 *   const { HtmlDebugger } = require('./html-debug');
 *
 *   const debug = new HtmlDebugger(page, {
 *     enabled: true,
 *     baseDir: 'snapshots/html-debug',
 *     autoSnapshot: true,
 *     watchMutations: false,
 *     maxHistory: 100,
 *     logFn: console.log
 *   });
 *
 *   await debug.start();
 *   await debug.snapshot('fill-att1-before-click', '点击 Continue 按钮前');
 *   await debug.snapshot('fill-att1-after-click', '点击 Continue 按钮后');
 *   await debug.report(); // 打印变更摘要
 *   await debug.stop();
 */

const fs = require('fs');
const path = require('path');
const paths = require('../core/paths');

// 确保目录存在
const HTML_DEBUG_DIR = path.join(paths.SNAPSHOTS_DIR, 'html-debug');
if (!fs.existsSync(HTML_DEBUG_DIR)) {
    fs.mkdirSync(HTML_DEBUG_DIR, { recursive: true });
}

class HtmlDebugger {
    constructor(page, options = {}) {
        this.page = page;
        this.options = {
            enabled: options.enabled !== false,
            baseDir: options.baseDir || HTML_DEBUG_DIR,
            autoSnapshot: options.autoSnapshot !== false,
            watchMutations: options.watchMutations || false,
            maxHistory: options.maxHistory || 100,
            logFn: options.logFn || (() => {}),
            sessionPrefix: options.sessionPrefix || `debug-${Date.now()}`,
        };

        this.seq = 0;
        this.history = [];       // 每次快照的元数据
        this.htmlFiles = [];     // 保存的文件列表
        this.mutationLog = [];   // MutationObserver 记录
        this._observer = null;
        this._startTime = Date.now();

        // 如果目录不存在则创建
        if (!fs.existsSync(this.options.baseDir)) {
            fs.mkdirSync(this.options.baseDir, { recursive: true });
        }
    }

    _timestamp() {
        return new Date().toISOString().replace(/[:.]/g, '-').slice(0, -5);
    }

    _seq() {
        return String(++this.seq).padStart(3, '0');
    }

    _elapsed() {
        return Date.now() - this._startTime;
    }

    _log(level, ...args) {
        const prefix = `[${level}] [html-debug]`;
        this.options.logFn(prefix, ...args);
    }

    /**
     * 启动调试模式
     */
    async start() {
        if (!this.options.enabled) return;
        this._log('INFO', 'HTML Debugger 启动');
        this._log('INFO', `输出目录: ${this.options.baseDir}`);
        this._log('INFO', `自动快照: ${this.options.autoSnapshot}, Mutation 监听: ${this.options.watchMutations}`);

        if (this.options.watchMutations) {
            await this._setupMutationObserver();
        }

        // 保存初始快照
        await this.snapshot('00-init', '初始状态');
    }

    /**
     * 停止调试模式
     */
    async stop() {
        if (!this.options.enabled) return;
        this._log('INFO', 'HTML Debugger 停止');

        if (this._observer) {
            try { this._observer.disconnect(); } catch (_) {}
            this._observer = null;
        }
    }

    /**
     * 保存一次 HTML 快照
     * @param {string} tag - 快照标签，如 'fill-att1-after-click'
     * @param {string} description - 快照描述
     * @returns {object|null} 快照元数据
     */
    async snapshot(tag, description = '') {
        if (!this.options.enabled) return null;

        try {
            if (this.page.isClosed()) {
                this._log('WARN', `快照失败 [${tag}]: page 已关闭`);
                return null;
            }

            const seq = this._seq();
            const elapsed = this._elapsed();
            const ts = this._timestamp();
            let url = '';
            let title = '';

            try {
                url = this.page.url();
                title = await this.page.title();
            } catch (_) {}

            // 生成文件名
            const safeTag = String(tag).replace(/[^a-zA-Z0-9_\-]/g, '_');
            const filename = `${seq}_${safeTag}_${ts}.html`;
            const filepath = path.join(this.options.baseDir, filename);

            // 获取 HTML
            let html = '';
            try {
                html = await this.page.content();
            } catch (e) {
                this._log('ERROR', `快照失败 [${tag}]: 获取 HTML 失败: ${e.message}`);
                return null;
            }

            // 保存 HTML 文件
            try {
                fs.writeFileSync(filepath, html, 'utf-8');
            } catch (e) {
                this._log('ERROR', `快照失败 [${tag}]: 写入文件失败: ${e.message}`);
                return null;
            }

            // 计算变更摘要（与上一次快照对比）
            let summary = null;
            if (this.history.length > 0) {
                try {
                    summary = this._computeDiff(this.history[this.history.length - 1].html, html);
                } catch (e) {
                    this._log('WARN', `Diff 计算失败 [${tag}]: ${e.message}`);
                }
            }

            // 记录元数据
            const entry = {
                seq,
                tag,
                description,
                filepath,
                filename,
                url,
                title,
                html,
                htmlSize: html.length,
                elapsed,
                timestamp: new Date().toISOString(),
                summary: summary || null,
                mutationCount: this.mutationLog.length,
            };

            this.history.push(entry);
            this.htmlFiles.push(filepath);

            // 限制历史长度
            if (this.history.length > this.options.maxHistory) {
                this.history.shift();
            }

            // 打印日志
            const sizeKb = (html.length / 1024).toFixed(1);
            const diffInfo = summary ? this._formatDiff(summary) : '';
            this._log('SNAP', `${seq} [${tag}] ${description || ''} (${sizeKb}KB, +${elapsed}ms) ${diffInfo}`);

            return entry;
        } catch (e) {
            this._log('ERROR', `快照失败 [${tag}]: ${e.message}`);
            return null;
        }
    }

    /**
     * 计算两个 HTML 之间的差异
     */
    _computeDiff(oldHtml, newHtml) {
        const result = {
            sizeDelta: newHtml.length - oldHtml.length,
            elementsAdded: [],
            elementsRemoved: [],
            attributesChanged: [],
            textChanged: [],
        };

        try {
            // 简单策略：提取 body 内的主要元素
            const oldBody = this._extractBodyElements(oldHtml);
            const newBody = this._extractBodyElements(newHtml);

            if (oldBody.length === 0 && newBody.length === 0) {
                return result;
            }

            const oldKeys = new Set(oldBody.map(e => e.key));
            const newKeys = new Set(newBody.map(e => e.key));

            // 新增
            for (const e of newBody) {
                if (!oldKeys.has(e.key)) {
                    result.elementsAdded.push(e);
                }
            }

            // 移除
            for (const e of oldBody) {
                if (!newKeys.has(e.key)) {
                    result.elementsRemoved.push(e);
                }
            }

            // 属性/文本变化
            for (const newEl of newBody) {
                if (oldKeys.has(newEl.key)) {
                    const oldEl = oldBody.find(e => e.key === newEl.key);
                    if (oldEl) {
                        if (oldEl.text !== newEl.text) {
                            result.textChanged.push({
                                key: newEl.key,
                                tag: newEl.tag,
                                from: oldEl.text.substring(0, 60),
                                to: newEl.text.substring(0, 60),
                            });
                        }
                        if (oldEl.attrs !== newEl.attrs) {
                            const oldAttrs = new Set(Object.keys(oldEl.attrs || {}));
                            const newAttrs = new Set(Object.keys(newEl.attrs || {}));
                            for (const attr of newAttrs) {
                                if (!oldAttrs.has(attr)) {
                                    result.attributesChanged.push({
                                        key: newEl.key, tag: newEl.tag,
                                        type: 'added', attr, value: newEl.attrs[attr]
                                    });
                                } else if ((oldEl.attrs[attr] || '') !== (newEl.attrs[attr] || '')) {
                                    result.attributesChanged.push({
                                        key: newEl.key, tag: newEl.tag,
                                        type: 'changed', attr,
                                        from: oldEl.attrs[attr] || '',
                                        to: newEl.attrs[attr] || ''
                                    });
                                }
                            }
                            for (const attr of oldAttrs) {
                                if (!newAttrs.has(attr)) {
                                    result.attributesChanged.push({
                                        key: newEl.key, tag: newEl.tag,
                                        type: 'removed', attr, value: oldEl.attrs[attr] || ''
                                    });
                                }
                            }
                        }
                    }
                }
            }
        } catch (e) {
            // diff 失败不影响主流程
        }

        return result;
    }

    _extractBodyElements(html) {
        const elements = [];
        const seen = new Set();

        // 用正则提取关键元素（简单实现，足够用于 diff）
        const tagPattern = /<(script|style|noscript|iframe|template|canvas|svg|math)[\s>]/i;
        const selPattern = /<([a-z][a-z0-9:-]*)\s+([^>]+)>/gi;
        const textPattern = /<[^>]+>([^<]{1,200})[^<]*<\/[a-z][a-z0-9:-]*>/gi;

        let match;
        const cleanHtml = html.replace(/<!--[\s\S]*?-->/g, '');

        // 提取带 id/class 的元素作为 key
        const idClassPattern = /<([a-z][a-z0-9:-]*)[^>]*\s+(id|class|name|type|role|data-testid|data-test)\s*=\s*["']([^"']+)["'][^>]*>/gi;
        while ((match = idClassPattern.exec(cleanHtml)) !== null) {
            const tag = match[1].toLowerCase();
            const attrName = match[2].toLowerCase();
            const attrVal = match[3];
            if (tagPattern.test(`<${tag}`)) continue;

            const key = `${tag}[${attrName}="${attrVal}"]`;
            if (seen.has(key)) continue;
            seen.add(key);

            // 提取相邻文本
            const afterTag = cleanHtml.substring(match.index, match.index + 300);
            const textMatch = afterTag.match(/^[^>]*>([^<]{0,100})/);
            const text = textMatch ? textMatch[1].trim() : '';

            // 提取主要属性
            const attrs = {};
            const attrSrc = match[2];
            const attrMap = /id|class|name|type|role|autocomplete|placeholder|aria-label|data-testid/i;
            for (const part of attrSrc.split(/\s+/)) {
                const m = part.match(/^([a-zA-Z:-]+)=["']([^"']{0,100})["']$/);
                if (m && attrMap.test(m[1])) {
                    attrs[m[1]] = m[2];
                }
            }

            elements.push({ key, tag, text, attrs });
        }

        return elements;
    }

    _formatDiff(summary) {
        if (!summary) return '';
        const parts = [];
        if (summary.elementsAdded.length > 0) {
            const added = summary.elementsAdded.slice(0, 3).map(e => {
                const cls = e.attrs.class ? `.${e.attrs.class.split(' ')[0]}` : '';
                return `<${e.tag}${cls}>`;
            }).join(', ');
            parts.push(`+${summary.elementsAdded.length} [${added}]`);
        }
        if (summary.elementsRemoved.length > 0) {
            const removed = summary.elementsRemoved.slice(0, 3).map(e => {
                const cls = e.attrs.class ? `.${e.attrs.class.split(' ')[0]}` : '';
                return `<${e.tag}${cls}>`;
            }).join(', ');
            parts.push(`-${summary.elementsRemoved.length} [${removed}]`);
        }
        if (summary.textChanged.length > 0) {
            const changed = summary.textChanged.slice(0, 2).map(e => {
                const cls = e.tag?.attrs?.class ? `.${e.tag.attrs.class.split(' ')[0]}` : '';
                return `<${e.tag}${cls}> "${e.from}" -> "${e.to}"`;
            }).join('; ');
            parts.push(`~${summary.textChanged.length} [${changed}]`);
        }
        if (summary.attributesChanged.length > 0) {
            parts.push(`attr:${summary.attributesChanged.length}`);
        }
        return parts.length > 0 ? `[${parts.join(' | ')}]` : '';
    }

    /**
     * 设置 MutationObserver 持续监听 DOM 变化
     */
    async _setupMutationObserver() {
        try {
            await this.page.evaluate(() => {
                window.__htmlDebugMutations = [];
                window.__htmlDebugObserver = new MutationObserver((mutations) => {
                    for (const m of mutations) {
                        if (m.type === 'childList') {
                            const added = m.addedNodes.length;
                            const removed = m.removedNodes.length;
                            if (added > 0 || removed > 0) {
                                const info = {
                                    type: 'childList',
                                    added,
                                    removed,
                                    target: m.target?.nodeName || '?',
                                    timestamp: Date.now(),
                                    targetClass: m.target?.className?.substring?.(0, 50) || ''
                                };
                                window.__htmlDebugMutations.push(info);
                            }
                        } else if (m.type === 'attributes') {
                            window.__htmlDebugMutations.push({
                                type: 'attr',
                                attrName: m.attributeName,
                                target: m.target?.nodeName || '?',
                                targetClass: m.target?.className?.substring?.(0, 30) || '',
                                oldValue: String(m.oldValue || '').substring(0, 50),
                                newValue: m.target?.getAttribute?.(m.attributeName) || '',
                                timestamp: Date.now()
                            });
                        }
                    }
                });
                window.__htmlDebugObserver.observe(document.body || document.documentElement, {
                    childList: true,
                    subtree: true,
                    attributes: true,
                    attributeOldValue: true,
                    attributeFilter: ['class', 'style', 'disabled', 'aria-disabled', 'value', 'data-state', 'data-visible']
                });
            });
            this._log('INFO', 'MutationObserver 已启动');
        } catch (e) {
            this._log('WARN', `MutationObserver 启动失败: ${e.message}`);
        }
    }

    /**
     * 手动触发一次增量快照（用于 MutationObserver 检测到变化后）
     */
    async mutationSnapshot(tag, description = '') {
        if (!this.options.enabled) return null;

        try {
            const mutations = await this.page.evaluate(() => {
                const m = window.__htmlDebugMutations || [];
                window.__htmlDebugMutations = [];
                return m;
            }).catch(() => []);

            if (mutations.length > 0) {
                this.mutationLog.push(...mutations);
                const m = mutations[0];
                this._log('MUT', `${mutations.length} mutations: ${m.type} on <${m.target || m.targetClass}>`);
            }
        } catch (_) {}

        return await this.snapshot(tag, description);
    }

    /**
     * 生成变更报告
     * @returns {object} 变更摘要报告
     */
    async report() {
        if (!this.options.enabled || this.history.length === 0) {
            return { snapshots: [], total: 0 };
        }

        const report = {
            session: this.options.sessionPrefix,
            startTime: this._startTime,
            endTime: Date.now(),
            duration: Date.now() - this._startTime,
            totalSnapshots: this.history.length,
            totalMutations: this.mutationLog.length,
            snapshots: [],
        };

        for (let i = 1; i < this.history.length; i++) {
            const prev = this.history[i - 1];
            const curr = this.history[i];
            const delta = curr.htmlSize - prev.htmlSize;
            report.snapshots.push({
                seq: curr.seq,
                tag: curr.tag,
                description: curr.description,
                url: curr.url,
                elapsed: curr.elapsed,
                sizeDelta: delta,
                summary: curr.summary,
            });
        }

        // 保存报告到文件
        const reportFile = path.join(
            this.options.baseDir,
            `${this.options.sessionPrefix}_report_${this._timestamp()}.json`
        );
        fs.writeFileSync(reportFile, JSON.stringify(report, null, 2), 'utf-8');

        this._log('INFO', `变更报告已保存: ${path.basename(reportFile)}`);
        this._log('INFO', `共 ${report.totalSnapshots} 次快照, ${report.totalMutations} 次 Mutation`);

        // 控制台打印摘要
        console.log('\n========== HTML Debug Report ==========');
        console.log(`会话: ${this.options.sessionPrefix}`);
        console.log(`持续时间: ${(report.duration / 1000).toFixed(1)}s`);
        console.log(`快照数量: ${report.totalSnapshots}`);
        console.log(`Mutation 次数: ${report.totalMutations}`);
        console.log('');
        console.log('快照序列:');
        for (const s of report.snapshots) {
            const arrow = s.sizeDelta >= 0 ? '+' : '';
            const diff = this._formatDiff(s.summary);
            console.log(`  [${s.seq}] ${s.tag} ${s.description ? `(${s.description})` : ''}`);
            console.log(`       URL: ${s.url}`);
            console.log(`       +${s.elapsed}ms | HTML ${arrow}${s.sizeDelta} bytes ${diff}`);
        }
        console.log('========================================\n');

        return report;
    }

    /**
     * 获取历史快照列表
     */
    getHistory() {
        return this.history.map(h => ({
            seq: h.seq,
            tag: h.tag,
            description: h.description,
            filepath: h.filepath,
            url: h.url,
            elapsed: h.elapsed,
            htmlSize: h.htmlSize,
        }));
    }

    /**
     * 读取指定快照的 HTML 内容
     */
    readSnapshot(seqOrTag) {
        const entry = this.history.find(h =>
            h.seq === String(seqOrTag) || h.tag === String(seqOrTag)
        );
        if (!entry) return null;
        try {
            return fs.readFileSync(entry.filepath, 'utf-8');
        } catch (_) {
            return null;
        }
    }
}

module.exports = { HtmlDebugger };
