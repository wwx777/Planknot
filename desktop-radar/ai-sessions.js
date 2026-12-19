(() => {
  const NOTIFY_KEY = 'planknot.aiNotify.v1';
  const SEEN_KEY = 'planknot.aiSeen.v1';
  const ALIAS_KEY = 'planknot.aiAliases.v1';

  let aiData = null;
  let aiStaleError = '';
  let aiFilter = 'all'; // 'all' | 'antigravity' | 'codex'
  let aiViewMode = 'inbox'; // 'inbox' | 'project'
  let aiQuery = '';
  let aiToast = '';
  let aiToastTimer = null;
  let aiLoading = false;
  let previewSessionId = '';
  let selectedSessionId = '';
  let editingAliasId = '';
  let showAllRecent = false;

  const detailCache = new Map();
  let hasBaselineScan = false;
  const prevStatusById = new Map();
  const prevUpdatedTsById = new Map();

  let aiNotifyEnabled = true;
  try {
    const saved = localStorage.getItem(NOTIFY_KEY);
    if (saved === '0' || saved === 'false') aiNotifyEnabled = false;
  } catch {}

  let seenById = {};
  try {
    const raw = localStorage.getItem(SEEN_KEY);
    if (raw) seenById = JSON.parse(raw) || {};
  } catch {}

  let aliasById = {};
  try {
    const raw = localStorage.getItem(ALIAS_KEY);
    if (raw) aliasById = JSON.parse(raw) || {};
  } catch {}

  const PROJECT_LABELS = {
    '01-Tools-and-Knowledge': '工具与知识库',
    '02-Courses-and-Study': '课程与学习',
    '03-Life-and-Admin': '生活与事务',
    '04-Careers-and-PhD': '实习与 PhD 申请',
    '05-Research': '科研项目',
  };

  const WORKSPACE_TO_CATEGORY = {
    '01-Tools-and-Knowledge': '工具',
    '02-Courses-and-Study': '课程',
    '03-Life-and-Admin': '生活',
    '04-Careers-and-PhD': '申请',
    '05-Research': '科研',
  };

  const ICONS = {
    bell: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5.5a4 4 0 10-8 0c0 4-1.5 5.2-1.5 5.2h11S12 9.5 12 5.5"/><path d="M6.8 13a1.3 1.3 0 002.4 0"/></svg>',
    bellOff: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6.3 2.4A4 4 0 0112 5.5c0 1.4.2 2.5.5 3.3M4 5.5c0 4-1.5 5.2-1.5 5.2h8.2"/><path d="M6.8 13a1.3 1.3 0 002.4 0M2 2l12 12"/></svg>',
    refresh: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M13.2 8a5.2 5.2 0 11-1.3-3.4"/><path d="M13.2 2.8v2.6h-2.6"/></svg>',
    pip: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="12" height="10" rx="2"/><rect x="7.8" y="7.2" width="4.4" height="3.6" rx="0.8" fill="currentColor" stroke="none"/></svg>',
    check: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5l3 3 6-6.5"/></svg>',
    eye: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M1.8 8s2.3-4.2 6.2-4.2S14.2 8 14.2 8s-2.3 4.2-6.2 4.2S1.8 8 1.8 8z"/><circle cx="8" cy="8" r="1.8"/></svg>',
    arrowUpRight: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 11L11 5M6 5h5v5"/></svg>',
    close: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
    search: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><circle cx="7.2" cy="7.2" r="4.5"/><path d="M10.6 10.6L13.8 13.8"/></svg>',
    link: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M6.8 9.2l2.4-2.4M5.4 10.6l-1.2 1.2a2.2 2.2 0 01-3.1-3.1l1.2-1.2M10.6 5.4l1.2-1.2a2.2 2.2 0 113.1 3.1l-1.2 1.2"/></svg>',
  };

  function persistSeen() {
    try {
      const entries = Object.entries(seenById);
      if (entries.length > 300) {
        entries.sort((a, b) => Number(b[1] || 0) - Number(a[1] || 0));
        seenById = Object.fromEntries(entries.slice(0, 200));
      }
      localStorage.setItem(SEEN_KEY, JSON.stringify(seenById));
    } catch {}
  }

  function persistAliases() {
    try {
      localStorage.setItem(ALIAS_KEY, JSON.stringify(aliasById));
    } catch {}
  }

  function escapeHtml(str) {
    if (typeof esc === 'function') return esc(str);
    return String(str ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function formatAge(seconds) {
    const s = Math.max(0, Number(seconds || 0));
    if (s < 45) return '刚刚';
    if (s < 3600) return Math.floor(s / 60) + 'm';
    if (s < 86400) return Math.floor(s / 3600) + 'h';
    return Math.floor(s / 86400) + 'd';
  }

  function displayTitle(s) {
    const custom = aliasById[s.id];
    return custom && String(custom).trim() ? String(custom).trim() : s.title;
  }

  function isSessionUnread(s) {
    if (!s || s.status !== 'waiting') return false;
    const seenTs = Number(seenById[s.id] || 0);
    return Number(s.updatedTs || 0) > seenTs + 1;
  }

  function markSessionRead(s, silent = false) {
    if (!s || !s.id) return;
    const ts = Number(s.updatedTs || 0) || Date.now() / 1000;
    seenById[s.id] = Math.max(Number(seenById[s.id] || 0), ts);
    persistSeen();
    syncNativeSummary();
    if (!silent && typeof page !== 'undefined' && page === 'ai') renderAiSessions();
  }

  function markAllRead() {
    const sessions = Array.isArray(aiData?.sessions) ? aiData.sessions : [];
    let changed = false;
    for (const s of sessions) {
      if (isSessionUnread(s)) {
        const ts = Number(s.updatedTs || 0) || Date.now() / 1000;
        seenById[s.id] = Math.max(Number(seenById[s.id] || 0), ts);
        changed = true;
      }
    }
    if (changed) {
      persistSeen();
      syncNativeSummary();
      showToast('已全部标为已读');
    }
  }

  function renderLightMarkdown(raw) {
    const text = String(raw || '').trim();
    if (!text) return '';
    const blocks = [];
    const codeRegex = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
    let last = 0;
    let match;
    while ((match = codeRegex.exec(text)) !== null) {
      if (match.index > last) blocks.push({ type: 'text', value: text.slice(last, match.index) });
      blocks.push({ type: 'code', lang: match[1] || '', value: match[2] });
      last = match.index + match[0].length;
    }
    if (last < text.length) blocks.push({ type: 'text', value: text.slice(last) });

    const formatInline = (line) => {
      let s = escapeHtml(line);
      s = s.replace(/`([^`]+)`/g, '<code class="ai-md-inline">$1</code>');
      s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      return s;
    };

    return blocks
      .map((blk) => {
        if (blk.type === 'code') {
          return `<pre class="ai-md-code"><code>${escapeHtml(blk.value.replace(/\n$/, ''))}</code></pre>`;
        }
        const lines = blk.value.split('\n');
        const out = [];
        let inList = false;
        for (const rawLine of lines) {
          const trimmed = rawLine.trim();
          if (!trimmed) {
            if (inList) {
              out.push('</ul>');
              inList = false;
            }
            continue;
          }
          const heading = trimmed.match(/^(#{1,4})\s+(.+)$/);
          if (heading) {
            if (inList) {
              out.push('</ul>');
              inList = false;
            }
            out.push(`<div class="ai-md-h">${formatInline(heading[2])}</div>`);
            continue;
          }
          const bullet = trimmed.match(/^[-*•]\s+(.+)$/) || trimmed.match(/^\d+\.\s+(.+)$/);
          if (bullet) {
            if (!inList) {
              out.push('<ul class="ai-md-list">');
              inList = true;
            }
            out.push(`<li>${formatInline(bullet[1])}</li>`);
            continue;
          }
          if (inList) {
            out.push('</ul>');
            inList = false;
          }
          out.push(`<p class="ai-md-p">${formatInline(trimmed)}</p>`);
        }
        if (inList) out.push('</ul>');
        return out.join('');
      })
      .join('');
  }

  function sessionLinkUrl(s) {
    if (s.launch && s.launch.deepLink) return s.launch.deepLink;
    return `${s.provider}://session/${s.id}`;
  }

  function findLinkedTasks(s) {
    if (typeof tasks === 'undefined' || !Array.isArray(tasks)) return [];
    const targetUrl = sessionLinkUrl(s);
    return tasks.filter(
      (t) =>
        !t.archived &&
        Array.isArray(t.links) &&
        t.links.some((l) => l && (l.url === targetUrl || String(l.url || '').includes(s.id)))
    );
  }

  function projectKeyFor(session) {
    const ws = String(session.workspace || '').trim();
    return ws || '__other__';
  }

  function projectMetaFor(key) {
    if (key === '__other__') return { title: '其他', folder: '' };
    return {
      title: PROJECT_LABELS[key] || key,
      folder: PROJECT_LABELS[key] ? key : '',
    };
  }

  function inferCategory(session) {
    const ws = String(session.workspace || '').trim();
    const mapped = WORKSPACE_TO_CATEGORY[ws];
    if (mapped && typeof categories !== 'undefined' && categories.includes(mapped)) return mapped;
    return (typeof categories !== 'undefined' && categories[0]) || '工具';
  }

  function showToast(msg) {
    aiToast = msg || '';
    if (aiToastTimer) clearTimeout(aiToastTimer);
    if (aiToast) {
      aiToastTimer = setTimeout(() => {
        aiToast = '';
        if (typeof page !== 'undefined' && page === 'ai') renderAiSessions();
      }, 2600);
    }
    if (typeof page !== 'undefined' && page === 'ai') renderAiSessions();
  }

  function toggleNotify() {
    aiNotifyEnabled = !aiNotifyEnabled;
    try {
      localStorage.setItem(NOTIFY_KEY, aiNotifyEnabled ? '1' : '0');
    } catch {}
    if (nativeStore()) {
      nativeStore().postMessage({ action: 'setAiNotifyEnabled', enabled: aiNotifyEnabled });
    }
    showToast(aiNotifyEnabled ? '已开启完成通知' : '已关闭完成通知');
  }

  function requestAiSessions() {
    if (!nativeStore()) {
      aiData = {
        error: '独立 HTML 预览无法扫描本机 AI 会话，请在 Planknot 原生 App 内打开。',
      };
      renderAiSessions();
      return;
    }
    if (aiLoading) return;
    aiLoading = true;
    nativeStore().postMessage({ action: 'loadAiSessions' });
  }

  function requestSessionDetail(s) {
    if (!s || !nativeStore()) return;
    const key = `${s.provider}:${s.id}`;
    const existing = detailCache.get(key);
    if (existing && existing.loading) return;
    if (existing && existing.ts === s.updatedTs && existing.data) return;
    detailCache.set(key, { loading: true, ts: s.updatedTs, data: existing?.data || null, error: '' });
    nativeStore().postMessage({ action: 'loadAiSessionDetail', provider: s.provider, sessionId: s.id });
  }

  function openAiApp(bundleId, copyText, deepLink, workspacePath, sessionObj = null) {
    if (!nativeStore()) {
      showToast('请在 Planknot 原生 App 内切换应用。');
      return;
    }
    if (sessionObj) markSessionRead(sessionObj, true);
    nativeStore().postMessage({
      action: 'openAiApp',
      bundleId,
      copyText: copyText || '',
      deepLink: deepLink || '',
      workspacePath: workspacePath || '',
    });
    if (sessionObj && typeof page !== 'undefined' && page === 'ai') renderAiSessions();
  }

  function copyPlainText(text, label = '已复制') {
    if (!text) return;
    if (nativeStore()) {
      nativeStore().postMessage({ action: 'copyPrompt', text });
      showToast(label);
    } else if (navigator.clipboard) {
      navigator.clipboard.writeText(text).then(() => showToast(label)).catch(() => {});
    }
  }

  function syncNativeSummary() {
    if (!nativeStore() || !aiData || !Array.isArray(aiData.sessions)) return;
    const sessions = aiData.sessions;
    const apps = Array.isArray(aiData.apps) ? aiData.apps : [];
    const codexApp = apps.find((a) => a.id === 'codex');
    const unreadItems = sessions.filter((s) => isSessionUnread(s));
    const runningItems = sessions.filter((s) => s.status === 'running');
    const summaryItems = [...unreadItems, ...runningItems].slice(0, 8).map((s) => ({
      id: s.id,
      provider: s.provider,
      providerName: s.providerName,
      title: displayTitle(s),
      workspace: projectMetaFor(projectKeyFor(s)).title,
      status: isSessionUnread(s) ? 'unread' : 'running',
      ageLabel: formatAge(s.ageSeconds),
      updatedTs: s.updatedTs,
      bundleId: s.launch?.bundleId || '',
      deepLink: s.launch?.deepLink || '',
      workspacePath: s.launch?.workspacePath || '',
      copyText: s.launch?.copyText || s.title || '',
    }));

    nativeStore().postMessage({
      action: 'syncAiSummary',
      runningCount: runningItems.length,
      unreadCount: unreadItems.length,
      quotaSummary: codexApp?.quota?.available ? codexApp.quota.summary : '',
      items: summaryItems,
    });
  }

  function checkCompletionNotifications(sessions) {
    if (!Array.isArray(sessions)) return;
    for (const s of sessions) {
      prevStatusById.set(s.id, s.status);
      prevUpdatedTsById.set(s.id, Number(s.updatedTs || 0));
    }
    hasBaselineScan = true;
  }

  function createTaskFromSession(s) {
    if (!nativeStore()) {
      showToast('请在 Planknot 原生 App 内创建任务。');
      return;
    }
    const title = displayTitle(s);
    const linkObj = {
      id: 'ai-' + String(s.id || Date.now()).slice(0, 24),
      type: 'chat',
      label: `${s.providerName} · ${String(title).slice(0, 48)}`,
      url: sessionLinkUrl(s),
    };
    const detailText = s.lastSnippet ? `${s.providerName}：${s.lastSnippet}` : `来自 ${s.providerName} 对话`;
    mutate({
      action: 'add',
      task: {
        title: String(title || 'AI 对话任务').slice(0, 140),
        category: inferCategory(s),
        lane: '进行中',
        kind: 'task',
        project: '',
        detail: detailText.slice(0, 240),
        due: '',
        source: '',
        linksJson: JSON.stringify([linkObj]),
      },
    });
    showToast('已转为进行中待办');
  }

  function linkSessionToTask(s, taskId) {
    if (!nativeStore() || !taskId) return;
    const t = (typeof tasks !== 'undefined' ? tasks : []).find((x) => x.id === taskId);
    if (!t) return;
    const existingLinks = Array.isArray(t.links) ? [...t.links] : [];
    const targetUrl = sessionLinkUrl(s);
    if (existingLinks.some((l) => l && (l.url === targetUrl || String(l.url || '').includes(s.id)))) {
      showToast('已关联到该任务');
      return;
    }
    existingLinks.push({
      id: 'ai-' + String(s.id || Date.now()).slice(0, 24) + '-' + existingLinks.length,
      type: 'chat',
      label: `${s.providerName} · ${String(displayTitle(s)).slice(0, 48)}`,
      url: targetUrl,
    });
    mutate({
      action: 'update',
      id: t.id,
      task: {
        title: t.title || '',
        category: t.cat || '工具',
        lane: t.lane || '进行中',
        kind: t.kind || 'task',
        project: t.project || '',
        detail: t.detail || '',
        due: t.due || '',
        source: t.source || '',
        stage: t.stage || '',
        reply: t.reply || '',
        contact: t.contact || '',
        submittedAt: t.submittedAt || '',
        replyCheckedAt: t.replyCheckedAt || '',
        followUp: t.followUp || '',
        endedAt: t.endedAt || '',
        endReason: t.endReason || '',
        interviewsJson: Array.isArray(t.interviews) && t.interviews.length ? JSON.stringify(t.interviews) : '',
        linksJson: JSON.stringify(existingLinks),
      },
    });
    showToast(`已关联「${String(t.title || '').slice(0, 16)}」`);
  }

  function appendSummaryToTask(s, taskId, summaryText) {
    if (!nativeStore() || !taskId || !summaryText) return;
    const note = `[${s.providerName}] ${String(summaryText).replace(/\s+/g, ' ').trim().slice(0, 180)}`;
    mutate({ action: 'addTimeline', id: taskId, title: note, date: '', milestone: false });
    showToast('已记入任务进展');
  }

  function openPreview(s) {
    if (!s) return;
    previewSessionId = s.id;
    selectedSessionId = s.id;
    editingAliasId = '';
    markSessionRead(s, true);
    requestSessionDetail(s);
    renderAiSessions();
  }

  function renderSessionRow(s, showWorkspace = true) {
    const unread = isSessionUnread(s);
    const isRunning = s.status === 'running';
    const dotClass = isRunning ? 'running' : unread ? 'unread' : 'idle';
    const meta = projectMetaFor(projectKeyFor(s));
    const providerShort = s.provider === 'antigravity' ? 'AGY' : 'Codex';
    const rightSignal = isRunning
      ? '<span class="ai-state-tag run">run</span>'
      : unread
        ? '<span class="ai-state-tag new">new</span>'
        : `<span class="ai-ws">${escapeHtml(showWorkspace && meta.title && meta.title !== '其他' ? meta.title : providerShort)}</span>`;
    const isSelected = selectedSessionId === s.id || previewSessionId === s.id;

    return `
      <article class="ai-row ${isSelected ? 'is-selected' : ''} ${unread ? 'is-unread' : ''}" data-ai-row="${escapeHtml(s.id)}" title="${escapeHtml(providerShort + ' · ' + s.title)}">
        <span class="ai-dot ${dotClass}"></span>
        <span class="ai-title">${escapeHtml(displayTitle(s))}</span>
        <div class="ai-row-meta">
          ${rightSignal}
          <div class="ai-row-tools">
            ${unread ? `<button type="button" class="ai-tool-btn" data-ai-ack="${escapeHtml(s.id)}" title="标为已读 (e)">${ICONS.check}</button>` : ''}
            <button type="button" class="ai-tool-btn" data-ai-preview="${escapeHtml(s.id)}" title="预览结论 (Space)">${ICONS.eye}</button>
          </div>
          <span class="ai-age">${escapeHtml(formatAge(s.ageSeconds))}</span>
        </div>
      </article>
    `;
  }

  function renderInboxView(filtered) {
    if (!filtered.length) {
      return '<div class="ai-empty">暂无匹配的会话</div>';
    }
    const activeList = filtered.filter((s) => s.status === 'running' || isSessionUnread(s));
    const unreadCount = activeList.filter((s) => isSessionUnread(s)).length;
    const restList = filtered.filter((s) => s.status !== 'running' && !isSessionUnread(s));
    const defaultRestCount = activeList.length ? 6 : 10;
    const visibleRest = showAllRecent ? restList : restList.slice(0, defaultRestCount);

    const sections = [];

    if (activeList.length) {
      sections.push(`
        <section class="ai-group">
          <div class="ai-group-head">
            <span class="ai-group-title">活跃与待看 <span class="ai-count">${activeList.length}</span></span>
            ${unreadCount > 0 ? '<button type="button" class="ai-text-btn" id="ai-mark-all-read">全部已读</button>' : ''}
          </div>
          <div class="ai-surface">${activeList.map((s) => renderSessionRow(s, true)).join('')}</div>
        </section>
      `);
    }

    if (restList.length) {
      sections.push(`
        <section class="ai-group">
          <div class="ai-group-head">
            <span class="ai-group-title">最近 <span class="ai-count">${restList.length}</span></span>
            ${restList.length > defaultRestCount ? `<button type="button" class="ai-text-btn" id="ai-toggle-recent">${showAllRecent ? '收起' : '展开全部'}</button>` : ''}
          </div>
          <div class="ai-surface">${visibleRest.map((s) => renderSessionRow(s, true)).join('')}</div>
        </section>
      `);
    }

    return sections.join('');
  }

  function renderProjectView(filtered) {
    if (!filtered.length) {
      return '<div class="ai-empty">暂无匹配的会话</div>';
    }

    const groupsMap = new Map();
    for (const s of filtered) {
      const key = projectKeyFor(s);
      if (!groupsMap.has(key)) groupsMap.set(key, []);
      groupsMap.get(key).push(s);
    }

    const groups = Array.from(groupsMap.entries()).map(([key, items]) => {
      const running = items.filter((x) => x.status === 'running').length;
      const unread = items.filter((x) => isSessionUnread(x)).length;
      const latestTs = Math.max(...items.map((x) => Number(x.updatedTs || 0)));
      return { key, items, running, unread, latestTs };
    });

    groups.sort((a, b) => {
      if ((b.unread > 0) !== (a.unread > 0)) return b.unread - a.unread;
      if ((b.running > 0) !== (a.running > 0)) return b.running - a.running;
      if (a.key === '__other__' && b.key !== '__other__') return 1;
      if (b.key === '__other__' && a.key !== '__other__') return -1;
      return b.latestTs - a.latestTs;
    });

    return groups
      .map((g) => {
        const meta = projectMetaFor(g.key);
        const sub = [g.unread ? `${g.unread} 待看` : '', g.running ? `${g.running} 运行` : '', `${g.items.length}`]
          .filter(Boolean)
          .join(' · ');
        return `
          <section class="ai-group">
            <div class="ai-group-head">
              <span class="ai-group-title">${escapeHtml(meta.title)} <span class="ai-count">${escapeHtml(sub)}</span></span>
            </div>
            <div class="ai-surface">${g.items.map((s) => renderSessionRow(s, false)).join('')}</div>
          </section>
        `;
      })
      .join('');
  }

  function renderPreviewDrawer(sessions) {
    if (!previewSessionId) return '';
    const s = sessions.find((x) => x.id === previewSessionId);
    if (!s) return '';
    const meta = projectMetaFor(projectKeyFor(s));
    const linked = findLinkedTasks(s);
    const openTasks = (typeof tasks !== 'undefined' ? tasks : []).filter((t) => !t.archived && !t.completed && t.kind !== 'board');
    const detailKey = `${s.provider}:${s.id}`;
    const detailState = detailCache.get(detailKey);
    const detailData = detailState?.data || null;
    const messages = Array.isArray(detailData?.messages) ? detailData.messages : [];
    const latestReply = detailData?.latestReply || null;
    const earlierMessages = latestReply ? messages.slice(0, Math.max(0, messages.length - 1)) : messages;
    const titleVal = displayTitle(s);
    const subMeta = [s.providerName, meta.title !== '其他' ? meta.title : '', s.branch || '', formatAge(s.ageSeconds)].filter(Boolean).join(' · ');

    return `
      <div class="ai-drawer-backdrop" id="ai-drawer-backdrop"></div>
      <aside class="ai-drawer" role="dialog" aria-label="对话预览">
        <div class="ai-drawer-top">
          <span class="ai-drawer-meta">${escapeHtml(subMeta)}</span>
          <button type="button" class="ai-icon-btn" id="ai-drawer-close" aria-label="关闭">${ICONS.close}</button>
        </div>

        ${
          editingAliasId === s.id
            ? `<form class="ai-alias-form" id="ai-alias-form">
                 <input id="ai-alias-input" type="text" value="${escapeHtml(titleVal)}" maxlength="80" placeholder="输入简短别名，留空恢复原标题">
                 <button type="submit" class="ai-btn-secondary">保存</button>
               </form>`
            : `<div class="ai-drawer-title-row">
                 <h3 class="ai-drawer-title">${escapeHtml(titleVal)}</h3>
                 <button type="button" class="ai-text-btn" id="ai-edit-alias">重命名</button>
               </div>`
        }

        <div class="ai-drawer-actions">
          <button type="button" class="ai-btn-primary" id="ai-drawer-jump">打开对话 ${ICONS.arrowUpRight}</button>
          ${
            linked.length && latestReply
              ? `<button type="button" class="ai-btn-secondary" id="ai-drawer-log-progress">记入进展</button>`
              : `<button type="button" class="ai-btn-secondary" id="ai-drawer-create-task">转为待办</button>`
          }
          ${latestReply ? `<button type="button" class="ai-btn-secondary" id="ai-drawer-copy-reply">复制</button>` : ''}
        </div>

        <div class="ai-drawer-body">
          <section class="ai-drawer-section">
            <div class="ai-drawer-label">
              <span>最新回复</span>
              ${latestReply?.at ? `<span>${escapeHtml(latestReply.at)}</span>` : ''}
            </div>
            ${
              detailState?.loading && !latestReply
                ? '<div class="ai-muted">正在加载…</div>'
                : latestReply
                  ? `<div class="ai-md">${renderLightMarkdown(latestReply.text)}</div>`
                  : s.lastSnippet
                    ? `<div class="ai-md"><p class="ai-md-p">${escapeHtml(s.lastSnippet)}</p></div>`
                    : '<div class="ai-muted">暂无可预览的回复</div>'
            }
          </section>

          <section class="ai-drawer-section ai-drawer-divider">
            <div class="ai-drawer-label">
              <span>关联任务</span>
              ${linked.length ? `<span>${linked.length}</span>` : ''}
            </div>
            ${
              linked.length
                ? `<div class="ai-linked-list">
                     ${linked
                       .map(
                         (t) =>
                           `<button type="button" class="ai-linked-chip" data-ai-open-task="${escapeHtml(t.id)}">${ICONS.link}<span>${escapeHtml(t.title)}</span></button>`
                       )
                       .join('')}
                   </div>`
                : ''
            }
            <div class="ai-link-row">
              <select id="ai-link-task-select" aria-label="选择任务">
                <option value="">关联已有任务…</option>
                ${openTasks
                  .slice(0, 60)
                  .map((t) => `<option value="${escapeHtml(t.id)}">[${escapeHtml(t.cat)}] ${escapeHtml(String(t.title || '').slice(0, 34))}</option>`)
                  .join('')}
              </select>
              <button type="button" class="ai-btn-secondary" id="ai-drawer-bind-task">关联</button>
            </div>
          </section>

          ${
            earlierMessages.length
              ? `<details class="ai-earlier">
                   <summary>更早的对话 (${earlierMessages.length})</summary>
                   <div class="ai-earlier-list">
                     ${earlierMessages
                       .map(
                         (m) => `
                           <div class="ai-msg ${escapeHtml(m.role)}">
                             <div class="ai-msg-head">
                               <span>${m.role === 'user' ? '你' : escapeHtml(s.providerName)}</span>
                               <span>${escapeHtml(m.at || '')}</span>
                             </div>
                             <div class="ai-md">${renderLightMarkdown(m.text)}</div>
                           </div>
                         `
                       )
                       .join('')}
                   </div>
                 </details>`
              : ''
          }
        </div>
      </aside>
    `;
  }

  function getFilteredSessions() {
    const sessions = Array.isArray(aiData?.sessions) ? aiData.sessions : [];
    const q = aiQuery.trim().toLowerCase();
    return sessions.filter((s) => {
      if (aiFilter === 'antigravity' && s.provider !== 'antigravity') return false;
      if (aiFilter === 'codex' && s.provider !== 'codex') return false;
      if (q) {
        const meta = projectMetaFor(projectKeyFor(s));
        const hay = [displayTitle(s), s.title, s.workspace, meta.title, s.branch, s.providerName, s.lastSnippet]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderAiSessions() {
    const box = document.querySelector('#ai-sessions-panel');
    if (!box) return;

    const searchFocused = document.activeElement && document.activeElement.id === 'ai-search-input';
    const selStart = searchFocused ? document.activeElement.selectionStart : null;

    if (!aiData) {
      box.innerHTML = '<div class="ai-empty">正在扫描本机会话…</div>';
      return;
    }

    if (aiData.error && !Array.isArray(aiData.sessions)) {
      box.innerHTML = `<div class="ai-empty">${escapeHtml(aiData.error)}</div>`;
      return;
    }

    const apps = Array.isArray(aiData.apps) ? aiData.apps : [];
    const sessions = Array.isArray(aiData.sessions) ? aiData.sessions : [];
    const filtered = getFilteredSessions();

    const codexApp = apps.find((a) => a.id === 'codex');
    const quotaText = codexApp?.quota?.available ? codexApp.quota.summary : '';

    box.innerHTML = `
      <div class="ai-bar">
        <div class="ai-bar-left">
          <div class="ai-tabs" role="tablist">
            <button type="button" class="${aiViewMode === 'inbox' ? 'active' : ''}" data-ai-mode="inbox">收件箱</button>
            <button type="button" class="${aiViewMode === 'project' ? 'active' : ''}" data-ai-mode="project">项目</button>
          </div>
          <span class="ai-bar-sep"></span>
          <div class="ai-filters">
            <button type="button" class="${aiFilter === 'all' ? 'active' : ''}" data-ai-filter="all">全部</button>
            <button type="button" class="${aiFilter === 'antigravity' ? 'active' : ''}" data-ai-filter="antigravity">Antigravity</button>
            <button type="button" class="${aiFilter === 'codex' ? 'active' : ''}" data-ai-filter="codex">Codex</button>
          </div>
        </div>
        <div class="ai-bar-right">
          ${aiToast ? `<span class="ai-toast">${escapeHtml(aiToast)}</span>` : ''}
          <div class="ai-search-box">
            ${ICONS.search}
            <input id="ai-search-input" type="search" value="${escapeHtml(aiQuery)}" placeholder="筛选 (/)" aria-label="筛选会话">
          </div>
          <button type="button" class="ai-icon-btn" id="ai-toggle-hud" title="显示或隐藏悬浮胶囊">${ICONS.pip}</button>
          <button type="button" class="ai-icon-btn" id="ai-refresh-now" title="刷新">${ICONS.refresh}</button>
        </div>
      </div>

      ${aiStaleError ? `<div class="ai-stale-banner">刷新失败（${escapeHtml(aiStaleError)}），显示上次结果。</div>` : ''}

      ${aiViewMode === 'inbox' ? renderInboxView(filtered) : renderProjectView(filtered)}
      ${quotaText ? `<div class="ai-footer-meta">Codex ${escapeHtml(quotaText)}</div>` : ''}
      ${renderPreviewDrawer(sessions)}
    `;

    const refreshBtn = box.querySelector('#ai-refresh-now');
    if (refreshBtn) refreshBtn.onclick = () => requestAiSessions();

    const hudBtn = box.querySelector('#ai-toggle-hud');
    if (hudBtn) {
      hudBtn.onclick = () => {
        if (nativeStore()) nativeStore().postMessage({ action: 'toggleAiHud' });
      };
    }

    const markAllBtn = box.querySelector('#ai-mark-all-read');
    if (markAllBtn) markAllBtn.onclick = () => markAllRead();

    const toggleRecentBtn = box.querySelector('#ai-toggle-recent');
    if (toggleRecentBtn) {
      toggleRecentBtn.onclick = () => {
        showAllRecent = !showAllRecent;
        renderAiSessions();
      };
    }

    box.querySelectorAll('[data-ai-mode]').forEach((btn) => {
      btn.onclick = () => {
        aiViewMode = btn.dataset.aiMode;
        renderAiSessions();
      };
    });

    box.querySelectorAll('[data-ai-filter]').forEach((btn) => {
      btn.onclick = () => {
        aiFilter = btn.dataset.aiFilter;
        renderAiSessions();
      };
    });

    const searchInput = box.querySelector('#ai-search-input');
    if (searchInput) {
      if (searchFocused) {
        searchInput.focus();
        if (typeof selStart === 'number') {
          try {
            searchInput.setSelectionRange(selStart, selStart);
          } catch {}
        }
      }
      searchInput.oninput = (e) => {
        aiQuery = e.target.value;
        renderAiSessions();
      };
    }

    const sessionById = new Map(sessions.map((s) => [s.id, s]));

    box.querySelectorAll('[data-ai-ack]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const s = sessionById.get(btn.dataset.aiAck);
        if (s) markSessionRead(s);
      };
    });

    box.querySelectorAll('[data-ai-preview]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const s = sessionById.get(btn.dataset.aiPreview);
        if (s) openPreview(s);
      };
    });

    box.querySelectorAll('[data-ai-open-task]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        previewSessionId = '';
        if (typeof openInspector === 'function') openInspector(btn.dataset.aiOpenTask);
      };
    });

    box.querySelectorAll('[data-ai-row]').forEach((row) => {
      row.onclick = () => {
        const s = sessionById.get(row.dataset.aiRow);
        if (!s) return;
        selectedSessionId = s.id;
        const l = s.launch || {};
        openAiApp(l.bundleId || '', l.copyText || s.title || '', l.deepLink || '', l.workspacePath || '', s);
      };
    });

    const closeDrawer = () => {
      previewSessionId = '';
      editingAliasId = '';
      renderAiSessions();
    };
    const drawerClose = box.querySelector('#ai-drawer-close');
    const drawerBackdrop = box.querySelector('#ai-drawer-backdrop');
    if (drawerClose) drawerClose.onclick = closeDrawer;
    if (drawerBackdrop) drawerBackdrop.onclick = closeDrawer;

    const activeSession = sessionById.get(previewSessionId);
    if (activeSession) {
      const jumpBtn = box.querySelector('#ai-drawer-jump');
      if (jumpBtn) {
        jumpBtn.onclick = () => {
          const l = activeSession.launch || {};
          openAiApp(l.bundleId || '', l.copyText || activeSession.title || '', l.deepLink || '', l.workspacePath || '', activeSession);
        };
      }
      const createBtn = box.querySelector('#ai-drawer-create-task');
      if (createBtn) createBtn.onclick = () => createTaskFromSession(activeSession);

      const detailData = detailCache.get(`${activeSession.provider}:${activeSession.id}`)?.data;
      const latestText = detailData?.latestReply?.text || activeSession.lastSnippet || '';

      const copyBtn = box.querySelector('#ai-drawer-copy-reply');
      if (copyBtn) copyBtn.onclick = () => copyPlainText(latestText, '已复制最新结论');

      const logBtn = box.querySelector('#ai-drawer-log-progress');
      if (logBtn) {
        logBtn.onclick = () => {
          const linked = findLinkedTasks(activeSession);
          if (linked.length) appendSummaryToTask(activeSession, linked[0].id, latestText);
        };
      }

      const editAliasBtn = box.querySelector('#ai-edit-alias');
      if (editAliasBtn) {
        editAliasBtn.onclick = () => {
          editingAliasId = activeSession.id;
          renderAiSessions();
          const inp = document.querySelector('#ai-alias-input');
          if (inp) {
            inp.focus();
            inp.select();
          }
        };
      }

      const aliasForm = box.querySelector('#ai-alias-form');
      if (aliasForm) {
        aliasForm.onsubmit = (e) => {
          e.preventDefault();
          const val = String(box.querySelector('#ai-alias-input')?.value || '').trim();
          if (val) aliasById[activeSession.id] = val.slice(0, 80);
          else delete aliasById[activeSession.id];
          persistAliases();
          editingAliasId = '';
          syncNativeSummary();
          renderAiSessions();
        };
      }

      const bindBtn = box.querySelector('#ai-drawer-bind-task');
      const selectEl = box.querySelector('#ai-link-task-select');
      if (bindBtn && selectEl) {
        bindBtn.onclick = () => {
          if (!selectEl.value) {
            showToast('请先选择一个任务');
            return;
          }
          linkSessionToTask(activeSession, selectEl.value);
        };
      }
    }
  }

  document.addEventListener('keydown', (e) => {
    if (typeof page === 'undefined' || page !== 'ai') return;
    const tag = (document.activeElement?.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select';

    if (e.key === 'Escape') {
      if (editingAliasId) {
        editingAliasId = '';
        renderAiSessions();
        return;
      }
      if (previewSessionId) {
        previewSessionId = '';
        renderAiSessions();
        return;
      }
      if (typing) document.activeElement.blur();
      return;
    }

    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.key === '/') {
      e.preventDefault();
      document.querySelector('#ai-search-input')?.focus();
      return;
    }

    const list = getFilteredSessions();
    if (!list.length) return;
    let idx = list.findIndex((s) => s.id === selectedSessionId);

    if (e.key === 'j' || e.key === 'ArrowDown') {
      e.preventDefault();
      idx = idx < 0 ? 0 : Math.min(list.length - 1, idx + 1);
      selectedSessionId = list[idx].id;
      renderAiSessions();
      return;
    }
    if (e.key === 'k' || e.key === 'ArrowUp') {
      e.preventDefault();
      idx = idx <= 0 ? 0 : idx - 1;
      selectedSessionId = list[idx].id;
      renderAiSessions();
      return;
    }
    if (idx < 0) return;
    const curr = list[idx];

    if (e.key === ' ') {
      e.preventDefault();
      if (previewSessionId === curr.id) {
        previewSessionId = '';
        renderAiSessions();
      } else {
        openPreview(curr);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const l = curr.launch || {};
      openAiApp(l.bundleId || '', l.copyText || curr.title || '', l.deepLink || '', l.workspacePath || '', curr);
    } else if (e.key === 'e') {
      e.preventDefault();
      markSessionRead(curr);
    } else if (e.key === 't') {
      e.preventDefault();
      createTaskFromSession(curr);
    }
  });

  window.todoAiSessionsReceive = (payload) => {
    aiLoading = false;
    if (payload && payload.error && aiData && Array.isArray(aiData.sessions)) {
      aiStaleError = payload.error;
    } else {
      aiStaleError = '';
      aiData = payload || { error: '未收到会话数据' };
      if (Array.isArray(aiData.sessions)) {
        checkCompletionNotifications(aiData.sessions);
        syncNativeSummary();
        if (previewSessionId) {
          const active = aiData.sessions.find((x) => x.id === previewSessionId);
          if (active) requestSessionDetail(active);
        }
      }
    }
    if (typeof page !== 'undefined' && page === 'ai') renderAiSessions();
  };

  window.todoAiDetailReceive = (payload) => {
    if (!payload || !payload.id || !payload.provider) return;
    const key = `${payload.provider}:${payload.id}`;
    const prev = detailCache.get(key);
    detailCache.set(key, {
      loading: false,
      ts: prev?.ts || 0,
      data: payload,
      error: payload.error || '',
    });
    if (typeof page !== 'undefined' && page === 'ai' && previewSessionId === payload.id) {
      renderAiSessions();
    }
  };

  window.todoAiMarkRead = (sessionId, updatedTs) => {
    if (!sessionId) return;
    const ts = Number(updatedTs || 0) || Date.now() / 1000;
    seenById[sessionId] = Math.max(Number(seenById[sessionId] || 0), ts);
    persistSeen();
    syncNativeSummary();
    if (typeof page !== 'undefined' && page === 'ai') renderAiSessions();
  };

  window.todoAiMarkAllRead = () => markAllRead();

  window.todoAiAppOpened = (_ok, message) => {
    showToast(message || '已切换应用');
  };

  window.todoAiNotifyResult = (_ok, message) => {
    showToast(message || '已触发通知');
  };

  window.requestAiSessions = requestAiSessions;
  window.renderAiSessions = renderAiSessions;
  window.__planknotAiHelpers = {
    formatAge,
    renderLightMarkdown,
    isSessionUnread,
  };
})();
