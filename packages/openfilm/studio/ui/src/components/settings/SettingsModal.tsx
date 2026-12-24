/**
 * Settings, opened from the app menu at the top left: a search and the sections in groups on the left, the section on the
 * right as a page of titled groups. General (the account, the theme and the language), Agents (in an app with a chat: the agents
 * it can use), Services (which model makes each kind of media, and the services connected for it), the keyboard
 * shortcuts, Advanced and Developer; the search finds a section by any phrase on it. At the
 * foot of the nav, links to OpenFilm's code and website.
 */
import React from 'react';
import { Settings2, Sun, Moon, Monitor, Boxes, Workflow, Bot, SquareTerminal, Loader2, ChevronLeft } from 'lucide-react';
import { LANGUAGES, phrasesUnder, useLanguage, useLanguageChoice, useT, type LanguageChoice } from '@/i18n';
import { studioHost, type HostDeveloper, type HostUpdateState } from '@/lib/host';
import { showWhatsNew } from '@/lib/whats-new';

import { hasNotes } from '../WhatsNew';
import { useWebUpdate } from '../UpdateButton';
import { api, type StudioVersion } from '@/api';
import { AgentsSection } from './AgentsSection';
import { DiagnosticsGroup } from './DiagnosticsGroup';
import { ModelsSection } from './ModelsSection';
import { SettingsSelect } from './SettingsSelect';
import { SettingsButton, SettingsGroup, SettingsItem, SettingsPage, SettingsSegmented, SettingsSwitch } from './ui';
import { useThemeMode, type ThemeMode } from './theme';
import { AccountGroup } from './AccountGroup';
import { StorageGroup, StorageEntry } from './StorageGroup';
import { LargeDialog, LargeDialogGroup, LargeDialogPage, LargeDialogPlace, LargeDialogSearch } from '../LargeDialog';

/**
 * A page of Settings: OpenFilm's own only. A plugin's settings, its keyboard shortcuts among them, are its own, opened
 * from its toolbar at the top bar's right (components/settings/PluginSettings), never mixed in here.
 */
export type SettingsSection = 'general' | 'agents' | 'models' | 'automation' | 'developer';
type OwnSection = SettingsSection;

/* the nav, in groups: OpenFilm's own, then help (Agents only inside an app with a chat: lib/host.ts `agents`;
   Developer always, for its diagnostics). Read as it is shown: the app may give Studio its host after this module
   has run (a build split into several files) */
const ownNav = (): Array<{ group: 'settings' | 'help'; sections: OwnSection[] }> => [
  { group: 'settings', sections: ['general', ...(studioHost?.agents ? ['agents' as const] : []), 'models', ...(workbenchBridge() ? ['automation' as const] : [])] },
  { group: 'help', sections: ['developer'] },
];


/** where OpenFilm lives, linked at the foot of the nav */
const LINKS = [
  { label: 'settings.links.github', href: 'https://github.com/openfilm/openfilm' },
  { label: 'settings.links.site', href: 'https://openfilm.dev' },
];

const SECTION_ICON: Record<OwnSection, React.ReactNode> = {
  general: <Settings2 size={18} strokeWidth={1.75} />,
  agents: <Bot size={18} strokeWidth={1.75} />,
  models: <Boxes size={18} strokeWidth={1.75} />,
  automation: <Workflow size={18} strokeWidth={1.75} />,
  developer: <SquareTerminal size={18} strokeWidth={1.75} />,
};

/** what a search through each section reads: its name and every phrase it shows (Notifications only where it shows:
    inside an app that offers them, lib/host.ts `notifications`) */
const SECTION_WORDS: Record<OwnSection, string | string[]> = {
  general: ['settings.account', 'settings.appearance', 'settings.storage', ...(studioHost?.notifications ? ['settings.notifications'] : [])],
  agents: 'settings.agents',
  models: ['settings.models', 'settings.providers'],
  automation: [],
  developer: ['settings.developer', 'settings.report'],
};

export interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  /** Where it opens (General when not given). */
  section?: SettingsSection;
}

/** Opens on General each time, or on the section asked for. */
export function SettingsModal({ open, onClose, section: opening }: SettingsModalProps) {
  const t = useT();
  const language = useLanguage();
  const [section, setSectionNow] = React.useState<SettingsSection>('general');
  /* a page under General (Storage), opened from its row; any other section shown leaves it */
  const [sub, setSub] = React.useState<'storage' | null>(null);
  const setSection = (id: SettingsSection) => { setSectionNow(id); setSub(null); };
  const [query, setQuery] = React.useState('');
  const search = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => { if (open) { setSectionNow(opening ?? 'general'); setSub(null); setQuery(''); } }, [open, opening]);

  const nameOf = (id: SettingsSection) => t(`settings.sections.${id}`);

  /* the sections a search finds: by their names and by every phrase on them */
  const words = React.useMemo(() => Object.fromEntries((Object.keys(SECTION_WORDS) as OwnSection[]).map((id) => [
    id, [id === 'automation' ? '自动化 工作台 剪辑交付 设备授权 链接管理后台 AI 自动包装 包装模型 智能体' : '', t(`settings.sections.${id}`), ...[SECTION_WORDS[id]].flat().flatMap((under) => phrasesUnder(under, language))].join('\n').toLowerCase(),
  ])) as Record<SettingsSection, string>, [t, language]);
  const needle = query.trim().toLowerCase();
  const nav = ownNav().map((group) => ({ ...group, sections: group.sections.filter((id) => !needle || words[id].includes(needle)) }))
    .filter((group) => group.sections.length > 0);
  const found = nav.flatMap((group) => group.sections);
  const showing: SettingsSection | null = found.includes(section) ? section : found[0] ?? null;
  const iconOf = (id: SettingsSection) => SECTION_ICON[id];

  if (!open) return null;

  return (
    <LargeDialog labelledBy="settings-title" label={t('settings.title')} closeLabel={t('settings.done')} onClose={onClose} focusFirst={search}
      side={(
        <>
          <LargeDialogSearch ref={search} value={query} onChange={setQuery} placeholder={t('settings.search')} />
          {nav.map((group) => (
            <LargeDialogGroup key={group.group} title={t(group.group === 'help' ? 'settings.groups.help' : 'settings.title')}>
              {group.sections.map((id) => (
                <LargeDialogPlace key={id} active={showing === id} onClick={() => setSection(id)} icon={iconOf(id)}>
                  {nameOf(id)}
                </LargeDialogPlace>
              ))}
            </LargeDialogGroup>
          ))}
          {found.length === 0 ? <p className="px-2.5 pt-4 text-[14px] text-[var(--text-faint)]">{t('settings.noResults')}</p> : null}
          <div className="mt-auto flex flex-wrap gap-x-4 gap-y-1 px-2.5 pt-6 text-[13px] text-[var(--text-faint)]">
            {LINKS.map((link) => (
              <a key={link.href} href={link.href} target="_blank" rel="noreferrer" className="rounded-[4px] transition hover:text-[var(--text)]">{t(link.label)}</a>
            ))}
          </div>
        </>
      )}>
      {/* one column in the middle of whatever room the window gives */}
      <LargeDialogPage pageKey={`${showing ?? 'none'}${showing === 'general' && sub ? `/${sub}` : ''}`} titleId="settings-title"
        title={showing === 'general' && sub ? (
          /* a page under General: the way back to it, then its own name */
          <span className="flex items-center gap-1.5">
            <button type="button" onClick={() => setSub(null)} data-settings-back=""
              className="-ml-2 flex items-center gap-0.5 rounded-[8px] px-2 py-0.5 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
              <ChevronLeft size={20} aria-hidden />{t('settings.sections.general')}
            </button>
            <span className="text-[var(--text-faint)]">/</span>
            {t('settings.storage.group')}
          </span>
        ) : showing ? nameOf(showing) : undefined}>
        {showing === 'general' && (sub === 'storage' ? <StorageGroup titled={false} /> : <GeneralSection onStorage={() => setSub('storage')} />)}
        {showing === 'agents' && <AgentsSection />}
        {showing === 'models' && <ModelsSection />}
        {showing === 'automation' && <WorkbenchSettings />}
        {showing === 'developer' && <DeveloperSection />}
      </LargeDialogPage>
    </LargeDialog>
  );
}

function GeneralSection({ onStorage }: { onStorage: () => void }) {
  const t = useT();
  const [mode, setMode] = useThemeMode();
  const [language, setLanguage] = useLanguageChoice();

  return (
    <SettingsPage>
      <AccountGroup />
      <SettingsGroup title={t('settings.appearance.group')}>
        <SettingsItem
          title={t('settings.appearance.theme')}
          description={t('settings.appearance.themeHint')}
          control={(
            <SettingsSegmented<ThemeMode>
              label={t('settings.appearance.theme')}
              value={mode}
              onChange={setMode}
              options={[
                { value: 'system', label: t('settings.appearance.system'), icon: <Monitor size={15} /> },
                { value: 'light', label: t('settings.appearance.light'), icon: <Sun size={15} /> },
                { value: 'dark', label: t('settings.appearance.dark'), icon: <Moon size={15} /> },
              ]}
            />
          )}
        />
        <SettingsItem
          title={t('settings.appearance.language')}
          description={t('settings.appearance.languageHint')}
          control={(
            /* each language named in itself, so a person who cannot read the one shown still finds theirs */
            <SettingsSelect<LanguageChoice>
              label={t('settings.appearance.language')}
              value={language}
              onChange={setLanguage}
              options={[
                { value: 'system', label: t('settings.appearance.languageSystem') },
                ...LANGUAGES.map((l) => ({ value: l.code, label: l.name })),
              ]}
            />
          )}
        />
      </SettingsGroup>
      {/* what CutFlow takes on this computer, and where its projects live: one row, its page a click away */}
      <SettingsGroup title={t('settings.storage.group')}>
        <StorageEntry onOpen={onStorage} />
      </SettingsGroup>
      {studioHost?.notifications ? <NotificationsGroup /> : null}
      {studioHost?.update?.onState ? <AppAboutGroup /> : <AboutGroup />}
    </SettingsPage>
  );
}

/** In the app: the system's notification of a chat's turn done, stopped or waiting, while its window is not in front. */
function NotificationsGroup() {
  const t = useT();
  const notifications = studioHost?.notifications;
  const [on, setOn] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    if (!notifications) return undefined;
    void notifications.get().then(setOn);
    return notifications.onChange(setOn);
  }, [notifications]);
  return (
    <SettingsGroup title={t('settings.notifications.group')}>
      <SettingsItem
        title={t('settings.notifications.turns')}
        description={t('settings.notifications.turnsHint')}
        /* drawn once the app has said whether they are on: no switch slid on each time the page opens */
        control={on === null ? null : <SettingsSwitch checked={on} label={t('settings.notifications.turns')} onChange={(next) => { setOn(next); void notifications?.set(next); }} />}
      />
    </SettingsGroup>
  );
}

/**
 * This Studio's version and whether npm has a newer openfilm. In the desktop app, Studio comes with the app and is
 * updated with it; anywhere else the person (or their agent) runs the latest, and the CLI restarts Studio on it.
 */
function AboutGroup() {
  const t = useT();
  const [info, setInfo] = React.useState<StudioVersion | null>(null);
  const [state, setState] = React.useState<'idle' | 'checking' | 'failed'>('idle');
  React.useEffect(() => { void api.version().then(setInfo).catch(() => {}); }, []);
  const inApp = Boolean(studioHost);
  /* Update here as in the top bar: Studio runs the newest and starts again on it */
  const web = useWebUpdate();
  const check = () => {
    setState('checking');
    const before = info?.checkedAt ?? null;
    void api.version(true)
      .then((v) => { setInfo(v); setState(v.checkedAt != null && v.checkedAt !== before ? 'idle' : 'failed'); })
      .catch(() => setState('failed'));
  };
  const status = inApp ? t('settings.about.inApp')
    : info?.source ? t('settings.about.source')
    : info && !info.checking ? t('settings.about.off')
    : state === 'checking' ? t('settings.about.checking')
    : state === 'failed' ? t('settings.about.failed')
    : info?.newer ? t('settings.about.newer').replace('{version}', info.latest ?? '')
    : info?.latest ? t('settings.about.upToDate')
    : t('settings.about.never');
  return (
    <SettingsGroup title={t('settings.about.group')}>
      <SettingsItem
        title={info ? `CutFlow ${info.version}` : 'CutFlow'}
        description={status}
        control={inApp || !info?.checking ? null : (
          <SettingsButton disabled={state === 'checking'} onClick={check}>{t('settings.about.check')}</SettingsButton>
        )}
      >
        {hasNotes(info?.version) ? <WhatsNewLink /> : null}
      </SettingsItem>
      {!inApp && !info?.source && info?.newer ? (
        <SettingsItem
          title={t('settings.about.howTitle')}
          description={web.update?.status === 'updating' ? t('update.webUpdating')
            : web.update?.status === 'waiting' ? t(web.update.reason === 'exporting' ? 'update.webExporting' : 'update.webMaking')
            : web.update?.status === 'failed' ? t('update.webFailed').replace('{error}', web.update.error)
            : t('settings.about.how')}
          control={(
            <>
              <code className="select-all rounded-md bg-[var(--bg-field)] px-2 py-1 font-mono text-[12px] text-[var(--text)]">npx -y openfilm@latest update</code>
              <SettingsButton variant="primary" disabled={!web.update || web.update.status === 'updating'} onClick={web.start}>
                {web.update?.status === 'updating' ? <Loader2 size={14} className="animate-spin" aria-hidden /> : null}
                {t('update.webUpdate')}
              </SettingsButton>
            </>
          )}
        />
      ) : null}
    </SettingsGroup>
  );
}

/** This release's notes again (components/WhatsNew). */
function WhatsNewLink() {
  const t = useT();
  return (
    <button type="button" onClick={() => showWhatsNew()}
      className="mb-2 text-[13.5px] text-[var(--text-muted)] underline underline-offset-2 transition hover:text-[var(--text)]">
      {t('settings.about.whatsNew')}
    </button>
  );
}

/** A check that answered this long ago is still news: opening About within it looks again only on a click. */
const CHECKED_FRESH_MS = 10 * 60_000;

/**
 * The app's version and its update (lib/host.ts `update`), as an app's About shows them: looked for on opening (unless
 * a check answered a few minutes ago), downloaded by itself with its progress, Restart when it is ready (it installs at
 * the next quit too). The menu's Check for Updates… stays.
 */
function AppAboutGroup() {
  const t = useT();
  const language = useLanguage();
  const update = studioHost?.update;
  const [state, setState] = React.useState<HostUpdateState | null>(null);
  const [refused, setRefused] = React.useState<string | null>(null);
  React.useEffect(() => update?.onState?.(setState), [update]);
  /* looked for once on opening, when the last answer is old or there is none */
  const looked = React.useRef(false);
  React.useEffect(() => {
    if (!state || looked.current) return;
    looked.current = true;
    const stale = state.checkedAt == null || Date.now() - state.checkedAt > CHECKED_FRESH_MS;
    if (stale && ['idle', 'current', 'error'].includes(state.status)) void update?.check?.();
  }, [state, update]);
  const check = () => { setRefused(null); void update?.check?.(); };
  const restart = () => {
    setRefused(null);
    void update?.restart().then((r) => { if (!r.ok && r.error) setRefused(r.error); });
  };
  const ago = (at: number) => {
    const minutes = Math.round((Date.now() - at) / 60_000);
    const rtf = new Intl.RelativeTimeFormat(language, { numeric: 'auto' });
    return minutes < 60 ? rtf.format(-minutes, 'minute') : minutes < 48 * 60 ? rtf.format(-Math.round(minutes / 60), 'hour') : rtf.format(-Math.round(minutes / 1440), 'day');
  };
  const s = state;
  const next = s?.availableVersion ?? '';
  const waiting = refused ?? (s?.status === 'ready' ? s.error : null);
  const why = waiting === 'agent-busy' ? t('update.agentBusy') : waiting === 'exporting' ? t('update.exporting')
    : waiting === 'install-failed' ? t('update.installFailed').replace('{version}', next) : null;
  const errorText = s?.error === 'offline' ? t('settings.about.appOffline') : s?.error === 'unavailable' ? t('settings.about.appUnavailable') : t('settings.about.appFailed');
  const busy = (text: string) => <span className="inline-flex items-center gap-1.5"><Loader2 size={13} className="animate-spin" aria-hidden />{text}</span>;
  const description = !s ? null
    : s.status === 'off' ? t('settings.about.appOff')
    : s.status === 'idle' || s.status === 'checking' ? busy(t('settings.about.checking'))
    : s.status === 'current' ? `${t('settings.about.upToDate')}${s.checkedAt ? ` ${t('settings.about.appChecked').replace('{time}', ago(s.checkedAt))}` : ''}`
    : s.status === 'available' || s.status === 'downloading' ? busy(`${t('settings.about.appDownloading').replace('{version}', next)}${s.status === 'downloading' ? ` ${Math.round(s.progress)}%` : ''}`)
    : s.status === 'staging' ? busy(t('settings.about.appStaging').replace('{version}', next))
    : s.status === 'ready' ? (why ?? t('update.ready').replace('{version}', next))
    : s.status === 'installing' ? busy(t('update.installing'))
    : errorText;
  const control = !s ? null
    : s.status === 'current' ? <SettingsButton onClick={check}>{t('settings.about.check')}</SettingsButton>
    : s.status === 'error' ? <SettingsButton onClick={check}>{t('settings.about.appRetry')}</SettingsButton>
    : s.status === 'ready' ? <SettingsButton variant="primary" onClick={restart}>{t('update.restart')}</SettingsButton>
    : null;
  return (
    <SettingsGroup title={t('settings.about.group')}>
      <SettingsItem
        title={`CutFlow ${s?.version ?? ''}`.trim()}
        badge={s?.channel === 'beta' ? <span className="rounded-full bg-[var(--bg-field)] px-2 py-0.5 text-[11.5px] text-[var(--text-muted)]">beta</span> : null}
        description={description}
        control={control}
      >
        {hasNotes(s?.version) ? <WhatsNewLink /> : null}
        {s?.status === 'downloading' ? (
          <div className="h-1 overflow-hidden rounded-full bg-[var(--bg-field)]" role="progressbar" aria-valuenow={Math.round(s.progress)} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full rounded-full bg-[var(--accent)] transition-[width]" style={{ width: `${Math.max(2, s.progress)}%` }} />
          </div>
        ) : null}
      </SettingsItem>
    </SettingsGroup>
  );
}

type LinkInfo = {
  enabled: boolean; status: string; code?: string; account?: string; linked?: boolean;
  autoPackage: boolean; packageAI: string; choices: Array<{ id: string; label: string }>;
};
function workbenchBridge() {
  return (globalThis as unknown as {openfilmNative?: {workbench?: (command: string) => Promise<LinkInfo>}}).openfilmNative?.workbench;
}

function WorkbenchSettings() {
  const bridge = workbenchBridge();
  const [info,setInfo] = React.useState<LinkInfo>();
  const [error,setError] = React.useState('');
  const [saving,setSaving] = React.useState(false);
  const pending = React.useRef(false);
  const update = React.useCallback(async (command = 'automation') => {
    if (!bridge || pending.current) return;
    const write = command !== 'automation';
    if (write) { pending.current = true; setSaving(true); }
    try {
      if (write) await bridge(command);
      const next = await bridge('automation');
      if (write || !pending.current) setInfo(next);
      if (write) setError('');
    } catch {
      setError(write ? '操作失败，请检查工作台链接及所选智能体。' : '无法读取工作台设置。');
    } finally {
      if (write) { pending.current = false; setSaving(false); }
    }
  }, [bridge]);
  React.useEffect(() => {
    void studioHost?.agents?.list();
    void update();
    const timer = setInterval(() => void update(), 2000);
    return () => clearInterval(timer);
  }, [update]);
  const available = info?.choices.some(c => c.id === info.packageAI);
  const locked = saving || !info?.account;
  return <SettingsPage>
    {error && <p role="alert">{error}</p>}
    <SettingsGroup title="CutFlow · 剪辑交付" footnote="按工作台账号的公司权限接单。暂停后停止接单，已下载的本地素材会保留。">
    <SettingsItem title="链接管理后台" description={[info?.account,info?.status].filter(Boolean).join(' · ')}
      control={<SettingsSwitch disabled={saving || !info} checked={!!info?.enabled} label="链接管理后台" onChange={on=>void update(on?'on':'off')} />} />
    {info?.code && <SettingsItem title={info.code} description="5 分钟有效。在工作台「剪辑交付 → CutFlow 设备」添加，核对工作台账号后在本机确认。" control={<button onClick={()=>void navigator.clipboard.writeText(info.code || '')}>复制配对码</button>} />}
    {info?.code && <SettingsItem title="client.heisedelu.cn" description="登录本人工作台账号，可处理已授权的多家公司订单。" control={<button onClick={()=>void update('browser')}>打开管理后台</button>} />}
    {info?.linked && <SettingsItem title="设备授权" description="解绑后需重新配对。" control={<button onClick={()=>void update('unlink')}>解除链接</button>} />}
    </SettingsGroup>
    <SettingsGroup title="AI 自动包装" footnote="仅影响后续工作台订单，可能消耗所选 AI 的额度。可在「智能体」中连接更多模型。">
      <SettingsItem title="启用自动包装" description="开启后自动处理绑定技能的新订单。关闭后仅接基础剪辑。"
        control={<SettingsSwitch label="AI 自动包装" checked={!!info?.autoPackage}
          disabled={locked || (!available && !info?.autoPackage)} onChange={on => void update(on ? 'package-on' : 'package-off')} />} />
      <SettingsItem title="包装模型" description={!info?.account ? '请先链接工作台。' : !available ? '所选 AI 不可用，已暂停接收包装订单。' : '独立于对话框中的模型选择。'}
        control={<select aria-label="包装模型" disabled={locked || !info?.choices.length} value={info?.packageAI ?? ''}
          className="max-w-[250px] truncate rounded-md bg-[var(--surface)] px-2 py-1.5 text-sm disabled:opacity-50"
          onChange={event => void update('package-ai:' + event.target.value)}>
          {!available && <option disabled value={info?.packageAI ?? ''}>{info?.packageAI === 'codex' ? 'Codex · 未连接' : '请选择可用模型'}</option>}
          {info?.choices.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>} />
    </SettingsGroup>
  </SettingsPage>;
}

function DeveloperSection() {
  const t = useT();
  const developer = studioHost?.developer;
  const [prefs, setPrefs] = React.useState<HostDeveloper | null>(null);
  React.useEffect(() => {
    if (!developer) return undefined;
    void developer.get().then(setPrefs);
    return developer.onChange(setPrefs);
  }, [developer]);
  const change = (next: Partial<HostDeveloper>) => {
    setPrefs((was) => (was ? { ...was, ...next } : was));
    void developer?.set(next);
  };
  return (
    <SettingsPage note={t('settings.developer.intro')}>
      <DiagnosticsGroup />
      {developer ? (
        <SettingsGroup title={t('settings.developer.group')} footnote={t('settings.developer.where')}>
          {/* drawn once the app has said whether each is on: drawn off first, a switch slid on each time the page opened */}
          <SettingsItem
            title={t('settings.developer.changes')}
            description={t('settings.developer.changesHint')}
            control={prefs ? <SettingsSwitch checked={prefs.changes} label={t('settings.developer.changes')} onChange={(on) => change({ changes: on })} /> : null}
          />
          <SettingsItem title="显示每轮 Token 用量" description="显示每轮对话的输入、输出和缓存读取 Token，汇总本轮的模型调用。"
            control={prefs ? <SettingsSwitch checked={prefs.tokenUsage === true} label="显示每轮 Token 用量" onChange={on => change({ tokenUsage: on })} /> : null} />
          <SettingsItem
            title={t('settings.developer.logs')}
            description={t('settings.developer.logsHint')}
            control={prefs ? <SettingsSwitch checked={prefs.logs} label={t('settings.developer.logs')} onChange={(on) => change({ logs: on })} /> : null}
          />
        </SettingsGroup>
      ) : null}
    </SettingsPage>
  );
}
