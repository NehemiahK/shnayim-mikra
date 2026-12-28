import { useEffect, useRef, useState } from 'react';
import type { TranslationKey } from '../i18n.js';
import { useT } from '../hooks/useT.js';
import { formatCode } from '../lib/sync-crypto.js';
import {
  connectWithCode,
  deleteSyncedData,
  disconnect,
  syncLink,
  syncNow,
  syncSupported,
  turnOnSync,
  useSync,
  type ConnectResult,
  type SyncStatus,
} from '../store/sync.js';
import { Row, Section } from './Field.js';

const BUTTON = 'min-h-9 shrink-0 rounded-lg px-3 text-sm ring-1 ring-[var(--color-line)] disabled:opacity-50';

const STATUS: Record<SyncStatus, TranslationKey> = {
  idle: 'syncIdle',
  syncing: 'syncSyncing',
  waiting: 'syncWaiting',
  missing: 'syncMissing',
  deleted: 'syncDeleted',
};

const PROBLEM: Record<Exclude<ConnectResult, 'ok'>, TranslationKey> = {
  invalid: 'syncInvalid',
  notFound: 'syncNotFound',
  failed: 'syncFailed',
};

export function SyncSection(): React.JSX.Element {
  const { t } = useT();
  const code = useSync((s) => s.code);
  const ref = useRef<HTMLDivElement>(null);

  // Arriving by a sync link: this section is what the reader came for.
  useEffect(() => {
    if (useSync.getState().offered !== null) ref.current?.scrollIntoView({ block: 'center' });
  }, []);

  return (
    <div ref={ref}>
      <Section title={t('sync')}>
        {!syncSupported() ? (
          <Row label={t('syncUnsupported')}>{null}</Row>
        ) : code === null ? (
          <SyncOff />
        ) : (
          <SyncOn code={code} />
        )}
      </Section>
    </div>
  );
}

function SyncOff(): React.JSX.Element {
  const { t } = useT();
  const offered = useSync((s) => s.offered);
  const status = useSync((s) => s.status);
  const [input, setInput] = useState(offered === null ? '' : formatCode(offered));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<TranslationKey | null>(null);

  const run = async (action: () => Promise<ConnectResult>): Promise<void> => {
    setBusy(true);
    setProblem(null);
    const result = await action();
    // On success this has been replaced by the "on" view.
    if (result === 'ok') return;
    setProblem(PROBLEM[result]);
    setBusy(false);
  };

  return (
    <>
      <Row label={t('syncTurnOnLabel')} help={t('syncHelp')}>
        <button type="button" disabled={busy} className={BUTTON} onClick={() => { void run(turnOnSync); }}>
          {t('syncTurnOn')}
        </button>
      </Row>
      <Row stacked label={t('syncHaveCode')} help={t('syncHaveCodeHelp')}>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => connectWithCode(input));
          }}
        >
          <input
            value={input}
            onChange={(e) => { setInput(e.target.value); }}
            aria-label={t('syncHaveCode')}
            dir="ltr"
            autoCapitalize="characters"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            className="min-h-9 min-w-0 flex-1 rounded-lg bg-[var(--color-paper)] px-3 font-mono text-base ring-1 ring-[var(--color-line)]"
          />
          <button type="submit" disabled={busy || input.trim() === ''} className={BUTTON}>
            {t('syncConnect')}
          </button>
        </form>
      </Row>
      <p role="status" className="px-4 text-sm not-empty:py-3">
        {problem !== null ? t(problem) : status === 'deleted' ? t('syncDeleted') : ''}
      </p>
    </>
  );
}

function SyncOn({ code }: { code: string }): React.JSX.Element {
  const { t } = useT();
  const status = useSync((s) => s.status);
  const [copied, setCopied] = useState(false);
  const [deleteFailed, setDeleteFailed] = useState(false);

  const copy = (): void => {
    navigator.clipboard.writeText(formatCode(code)).then(
      () => { setCopied(true); },
      () => { /* not permitted; the code is on screen to select by hand */ },
    );
  };

  return (
    <>
      <div className="flex items-center justify-between gap-4 px-4 py-3">
        <p role="status" className="text-sm font-medium">{t(STATUS[status])}</p>
        <button
          type="button"
          disabled={status === 'syncing'}
          className={BUTTON}
          onClick={() => { void syncNow(); }}
        >
          {t('syncNow')}
        </button>
      </div>
      <Row stacked label={t('syncCode')} help={t('syncCodeHelp')}>
        <div className="flex items-center justify-between gap-3">
          <code dir="ltr" className="min-w-0 select-all break-words text-sm">{formatCode(code)}</code>
          <button type="button" className={BUTTON} onClick={copy}>
            {copied ? t('syncCopied') : t('syncCopy')}
          </button>
        </div>
        <QrCode text={syncLink(code)} label={t('syncQr')} />
      </Row>
      <Row label={t('syncStop')} help={t('syncStopHelp')}>
        <button type="button" className={BUTTON} onClick={disconnect}>
          {t('syncStopAction')}
        </button>
      </Row>
      <Row label={t('syncDelete')} help={deleteFailed ? t('syncFailed') : t('syncDeleteHelp')}>
        <button
          type="button"
          className={`${BUTTON} text-red-600 dark:text-red-400`}
          onClick={() => {
            if (!window.confirm(t('syncDeleteConfirm'))) return;
            void deleteSyncedData().then((ok) => { setDeleteFailed(!ok); });
          }}
        >
          {t('syncDeleteAction')}
        </button>
      </Row>
    </>
  );
}

function QrCode({ text, label }: { text: string; label: string }): React.JSX.Element | null {
  const [qr, setQr] = useState<{ size: number; path: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    // Loaded only here; most readers never need it.
    import('uqr')
      .then(({ encode }) => {
        if (cancelled) return;
        const { data, size } = encode(text, { border: 4 });
        const path = data
          .flatMap((row, y) => row.map((dark, x) => (dark ? `M${String(x)} ${String(y)}h1v1h-1z` : '')))
          .join('');
        setQr({ size, path });
      })
      .catch(() => { /* the code can still be typed */ });
    return () => { cancelled = true; };
  }, [text]);

  if (!qr) return null;
  // Black on white in either theme: many scanners cannot read an inverted code.
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${String(qr.size)} ${String(qr.size)}`}
      shapeRendering="crispEdges"
      className="mx-auto mt-3 w-48 rounded-lg bg-white"
    >
      <path d={qr.path} fill="#000" />
    </svg>
  );
}
