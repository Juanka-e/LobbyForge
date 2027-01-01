'use client';

import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { Modal } from '@/components/Modal';
import { Button, IconButton } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Field, SearchInput, Select, TextArea, TextInput } from '@/components/ui/Controls';
import { Badge, EmptyState, Notice, PageHeader, Section, type Tone } from '@/components/ui/Page';
import { FOCUS_RING } from '@/components/ui/styles';
import { useT } from '@/lib/i18n/client';

export interface CardView {
  id: string;
  word: string;
  forbiddenWords: string;
  difficulty: string;
  category: string;
  ordinal: number;
}

export interface CardPackView {
  id: string;
  pluginId: string;
  slug: string;
  name: string;
  language: string;
  description: string | null;
  isBuiltIn: boolean;
  cardCount: number;
}

type Draft = { word: string; forbiddenWords: string; difficulty: string; category: string };

const EMPTY_DRAFT: Draft = { word: '', forbiddenWords: '', difficulty: 'easy', category: 'general' };

const DIFFICULTY_LABEL_KEYS: Record<string, string> = {
  easy: 'admin.plugins.difficulty.easy',
  medium: 'admin.plugins.difficulty.medium',
  hard: 'admin.plugins.difficulty.hard',
};

const DIFFICULTY_TONES: Record<string, Tone> = { easy: 'success', medium: 'warning', hard: 'danger' };

const LANGUAGE_CODE = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/;

/** "tr" → "Turkish", in the viewer's language; the code itself when the browser does not know it. */
function languageName(locale: string, code: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

function parseForbidden(raw: string): string[] {
  // Accept comma, semicolon, or newline separated forbidden words.
  return raw
    .split(/[,;\n]/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .slice(0, 10);
}

/** Carries a sentence for the person, unlike the errors fetch throws. */
class Refused extends Error {}

export default function PluginsClient({
  initialPacks,
  loadFailed,
}: {
  initialPacks: CardPackView[];
  loadFailed: boolean;
}) {
  const t = useT();
  const [packs, setPacks] = useState(initialPacks);
  // V4-011: cards load lazily per selected pack (?packId=…); undefined
  // means "not loaded yet", null means "loading failed".
  const [cardsByPack, setCardsByPack] = useState<
    Record<string, { status: 'loading' | 'ready' | 'error'; cards: CardView[] } | undefined>
  >({});
  const latestLoad = useRef(new Map<string, object>());
  const [selectedPackId, setSelectedPackId] = useState<string | null>(
    initialPacks.length > 0 ? initialPacks[0]!.id : null
  );
  const [message, setMessage] = useState<{ tone: Tone; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const [query, setQuery] = useState('');
  const [creatingPack, setCreatingPack] = useState(false);
  /** The word being written: null card = a new one. */
  const [wordDialog, setWordDialog] = useState<{ card: CardView | null } | null>(null);
  const [pendingDeletePack, setPendingDeletePack] = useState<CardPackView | null>(null);
  const [pendingDeleteCard, setPendingDeleteCard] = useState<CardView | null>(null);

  const selectedPack = useMemo(
    () => packs.find((p) => p.id === selectedPackId) ?? null,
    [packs, selectedPackId]
  );

  // Lazy card detail (V4-011): fetch the selected pack's cards once per
  // cache invalidation. V5-008: a real tri-state — 'loading' / 'ready' /
  // 'error' — a failed load is NO longer masked as an empty pack.
  // Marking a pack as loading changes `cardsByPack` and so runs this effect
  // again: a cleanup that dropped the answer left every pack on "Loading…"
  // for ever. Only a newer load of the same pack replaces this one.
  useEffect(() => {
    if (!selectedPackId || cardsByPack[selectedPackId] !== undefined) return;
    const packId = selectedPackId;
    const load = {};
    latestLoad.current.set(packId, load);
    const settle = (state: { status: 'ready' | 'error'; cards: CardView[] }) => {
      if (latestLoad.current.get(packId) === load) setCardsByPack((prev) => ({ ...prev, [packId]: state }));
    };
    setCardsByPack((prev) => ({ ...prev, [packId]: { status: 'loading', cards: [] } }));
    void (async () => {
      try {
        const res = await fetch(`/api/admin/card-packs?packId=${packId}`, { credentials: 'same-origin' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as { cards: CardView[] };
        settle({ status: 'ready', cards: data.cards });
      } catch {
        settle({ status: 'error', cards: [] });
      }
    })();
  }, [selectedPackId, cardsByPack]);

  const cardState = selectedPackId ? cardsByPack[selectedPackId] : undefined;

  async function reload(): Promise<CardPackView[]> {
    const res = await fetch('/api/admin/card-packs', { credentials: 'same-origin' });
    if (!res.ok) throw new Refused(t('admin.plugins.reloadFailed'));
    const data = (await res.json()) as { packs: CardPackView[] };
    setPacks(data.packs);
    if (data.packs.length === 0) {
      setSelectedPackId(null);
    } else if (!data.packs.some((p) => p.id === selectedPackId)) {
      setSelectedPackId(data.packs[0]!.id);
    }
    return data.packs;
  }

  /** Drop the cached cards for a pack so the loader effect refetches. */
  function invalidateCards(packId: string | null) {
    if (!packId) return;
    setCardsByPack((prev) => ({ ...prev, [packId]: undefined }));
  }

  async function call(
    body: Record<string, unknown>,
    successMessage: string,
    selectPackId?: string
  ): Promise<CardPackView[] | null> {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch('/api/admin/card-packs', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        // The route answers in English only, without a code; its status says enough.
        throw new Refused(t(res.status === 409 ? 'admin.plugins.conflict' : 'admin.plugins.failed'));
      }
      const reloaded = await reload();
      const target = selectPackId ?? selectedPackId;
      if (selectPackId) setSelectedPackId(selectPackId);
      invalidateCards(target);
      setMessage({ tone: 'success', text: successMessage });
      return reloaded;
    } catch (err) {
      setMessage({ tone: 'danger', text: err instanceof Refused ? err.message : t('shell.profile.error.network') });
      return null;
    } finally {
      setBusy(false);
    }
  }

  /** An old failure is not about the dialog opening now. */
  function openDialog(open: () => void) {
    setMessage(null);
    open();
  }
  const dialogError = message?.tone === 'danger' ? message.text : null;

  async function createPack(name: string, language: string, description: string) {
    const ok = await call(
      { action: 'create-pack', name, language, description: description || undefined },
      t('admin.plugins.packCreated', { name })
    );
    // A refused pack stays open with what was typed; the dialog shows why.
    if (!ok) return;
    setCreatingPack(false);
    // V5-008: open the new pack (found by its name in the RELOADED list —
    // `packs` here would be a stale closure).
    const created = ok.find((p) => p.name === name);
    if (created) {
      setSelectedPackId(created.id);
      invalidateCards(created.id);
    }
  }

  async function saveWord(card: CardView | null, draft: Draft) {
    if (!selectedPack) return;
    const word = draft.word.trim();
    const fields = {
      word,
      forbiddenWords: parseForbidden(draft.forbiddenWords),
      difficulty: draft.difficulty,
      category: draft.category.trim() || 'general',
    };
    const ok = await call(
      card ? { action: 'update-card', cardId: card.id, ...fields } : { action: 'add-card', packId: selectedPack.id, ...fields },
      card ? t('admin.plugins.wordUpdated', { word }) : t('admin.plugins.wordAdded', { word, pack: selectedPack.name })
    );
    if (ok) setWordDialog(null);
  }

  async function deleteCard(card: CardView) {
    await call({ action: 'delete-card', cardId: card.id }, t('admin.plugins.wordDeleted', { word: card.word }));
    setPendingDeleteCard(null);
  }

  async function deletePack(pack: CardPackView) {
    await call({ action: 'delete-pack', packId: pack.id }, t('admin.plugins.packDeleted', { name: pack.name }));
    setPendingDeletePack(null);
  }

  async function duplicatePack(pack: CardPackView) {
    // The copy's name is deterministic — pick it out of the RELOADED
    // summaries and select it (V5-008). The " (copy)" suffix is the name
    // the SERVER gives the copy, so it is matched verbatim, not translated.
    const copyName = `${pack.name} (copy)`.slice(0, 100);
    const reloaded = await call(
      { action: 'duplicate-pack', packId: pack.id },
      t('admin.plugins.packDuplicated', { name: copyName })
    );
    const copy = reloaded?.find((p) => p.name === copyName);
    if (copy) {
      setSelectedPackId(copy.id);
      invalidateCards(copy.id);
    }
  }

  const needle = query.trim().toLocaleLowerCase(t.locale);
  const cards = (cardState?.cards ?? []).filter(
    (card) =>
      !needle || `${card.word} ${card.forbiddenWords} ${card.category}`.toLocaleLowerCase(t.locale).includes(needle)
  );

  return (
    <>
      <PageHeader
        title={t('admin.plugins.title')}
        description={t('admin.plugins.intro')}
        actions={
          <Button variant="primary" icon="add" onClick={() => openDialog(() => setCreatingPack(true))}>
            {t('admin.plugins.newPack')}
          </Button>
        }
      />

      {loadFailed ? (
        <Notice tone="danger" className="mb-6">
          {t('admin.plugins.loadError')}
        </Notice>
      ) : null}
      {message ? (
        <Notice tone={message.tone} role={message.tone === 'danger' ? 'alert' : 'status'} className="mb-6">
          {message.text}
        </Notice>
      ) : null}

      {packs.length === 0 ? (
        loadFailed ? null : (
          <EmptyState icon="dictionary" title={t('admin.plugins.noPacks')} />
        )
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2" aria-label={t('admin.plugins.packs')}>
          {packs.map((pack) => {
            const selected = pack.id === selectedPackId;
            return (
              <li key={pack.id} className="min-w-0">
                <button
                  type="button"
                  aria-pressed={selected}
                  onClick={() => {
                    setSelectedPackId(pack.id);
                    setQuery('');
                    setMessage(null);
                  }}
                  className={`w-full rounded-lg border px-3.5 py-2.5 text-left transition-colors duration-150 ${FOCUS_RING} ${
                    selected ? 'border-primary bg-primary/10' : 'border-border-subtle hover:bg-surface-container'
                  }`}
                >
                  <span className="block truncate text-sm font-medium text-text-primary">{pack.name}</span>
                  <span className="block text-[0.8125rem] leading-5 text-text-muted">
                    {[
                      languageName(t.locale, pack.language),
                      t('admin.plugins.wordCount', { count: pack.cardCount }),
                      pack.isBuiltIn ? t('admin.plugins.builtIn') : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {selectedPack ? (
        <Section
          className="mt-9"
          title={selectedPack.name}
          description={selectedPack.isBuiltIn ? t('admin.plugins.builtInNotice') : selectedPack.description}
          actions={
            <>
              <Button size="sm" icon="content_copy" onClick={() => void duplicatePack(selectedPack)} disabled={busy}>
                {t('admin.plugins.duplicate')}
              </Button>
              {selectedPack.isBuiltIn ? null : (
                <>
                  <Button size="sm" variant="danger" icon="delete" onClick={() => setPendingDeletePack(selectedPack)} disabled={busy}>
                    {t('admin.plugins.deletePack')}
                  </Button>
                  <Button size="sm" variant="primary" icon="add" onClick={() => openDialog(() => setWordDialog({ card: null }))} disabled={busy}>
                    {t('admin.plugins.addWord')}
                  </Button>
                </>
              )}
            </>
          }
        >
          {cardState === undefined || cardState.status === 'loading' ? (
            <p className="py-4 text-sm text-text-muted">{t('admin.plugins.loadingWords')}</p>
          ) : cardState.status === 'error' ? (
            <div className="flex flex-wrap items-center gap-3">
              <Notice tone="danger" className="flex-1">
                {t('admin.plugins.loadWordsFailed')}
              </Notice>
              <Button onClick={() => invalidateCards(selectedPackId)}>{t('admin.plugins.retry')}</Button>
            </div>
          ) : cardState.cards.length === 0 ? (
            <EmptyState icon="dictionary" title={t('admin.plugins.noWords')} />
          ) : (
            <>
              <SearchInput
                label={t('admin.plugins.searchWords')}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="mb-2 max-w-sm"
              />
              {cards.length === 0 ? (
                <p className="py-4 text-sm text-text-muted">{t('admin.plugins.noMatch')}</p>
              ) : (
                <ul className="divide-y divide-border-subtle">
                  {cards.map((card) => (
                    <li key={card.id} className="flex items-center gap-3 py-2">
                      <div className="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-4">
                        <p className="break-words text-sm font-medium text-text-primary sm:w-40 sm:flex-none">{card.word}</p>
                        <p className="min-w-0 break-words text-[0.8125rem] leading-5 text-text-secondary sm:flex-1">{card.forbiddenWords}</p>
                        <p className="text-[0.8125rem] leading-5 text-text-muted sm:w-24 sm:flex-none sm:truncate">{card.category}</p>
                      </div>
                      <Badge tone={DIFFICULTY_TONES[card.difficulty] ?? 'neutral'}>
                        {DIFFICULTY_LABEL_KEYS[card.difficulty] ? t(DIFFICULTY_LABEL_KEYS[card.difficulty]!) : card.difficulty}
                      </Badge>
                      {selectedPack.isBuiltIn ? null : (
                        <span className="flex flex-none">
                          <IconButton
                            icon="edit"
                            label={t('admin.plugins.editWord', { word: card.word })}
                            onClick={() => openDialog(() => setWordDialog({ card }))}
                            disabled={busy}
                          />
                          <IconButton
                            icon="delete"
                            danger
                            label={t('admin.plugins.deleteWordNamed', { word: card.word })}
                            onClick={() => setPendingDeleteCard(card)}
                            disabled={busy}
                          />
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </Section>
      ) : null}

      {creatingPack ? <PackDialog busy={busy} error={dialogError} onClose={() => setCreatingPack(false)} onCreate={createPack} /> : null}
      {wordDialog ? (
        <WordDialog card={wordDialog.card} busy={busy} error={dialogError} onClose={() => setWordDialog(null)} onSave={(draft) => saveWord(wordDialog.card, draft)} />
      ) : null}
      {pendingDeleteCard ? (
        <ConfirmDialog
          title={t('admin.plugins.deleteWordTitle', { word: pendingDeleteCard.word })}
          confirmLabel={t('admin.plugins.deleteWord')}
          busy={busy}
          onConfirm={() => void deleteCard(pendingDeleteCard)}
          onClose={() => setPendingDeleteCard(null)}
        >
          {t('admin.plugins.deleteWordBody')}
        </ConfirmDialog>
      ) : null}
      {pendingDeletePack ? (
        <ConfirmDialog
          title={t('admin.plugins.deletePackTitle', { pack: pendingDeletePack.name })}
          confirmLabel={t('admin.plugins.deletePack')}
          busy={busy}
          onConfirm={() => void deletePack(pendingDeletePack)}
          onClose={() => setPendingDeletePack(null)}
        >
          {t('admin.plugins.deletePackBody', { count: pendingDeletePack.cardCount })}
        </ConfirmDialog>
      ) : null}
    </>
  );
}

function PackDialog({
  busy,
  error,
  onClose,
  onCreate,
}: {
  busy: boolean;
  /** Why the last try was refused. */
  error: string | null;
  onClose: () => void;
  onCreate: (name: string, language: string, description: string) => Promise<void>;
}) {
  const t = useT();
  const formId = useId();
  const [name, setName] = useState('');
  const [language, setLanguage] = useState('');
  const [description, setDescription] = useState('');
  const [tried, setTried] = useState(false);
  const code = language.trim().toLowerCase();
  const nameMissing = !name.trim();
  const codeInvalid = !LANGUAGE_CODE.test(code);

  function submit(event: FormEvent) {
    event.preventDefault();
    setTried(true);
    if (!nameMissing && !codeInvalid) void onCreate(name.trim(), code, description.trim());
  }

  return (
    <Modal
      open
      title={t('admin.plugins.newPack')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="primary" disabled={busy}>
            {busy ? t('admin.plugins.working') : t('admin.plugins.createPack')}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} className="grid gap-4" noValidate>
        <Field label={t('admin.plugins.packName')} error={tried && nameMissing ? t('admin.plugins.packNameRequired') : undefined}>
          {(ids) => <TextInput {...ids} value={name} onChange={(event) => setName(event.target.value)} maxLength={100} />}
        </Field>
        <Field
          label={t('admin.plugins.language')}
          hint={t('admin.plugins.languageHint')}
          error={tried && codeInvalid ? t('admin.plugins.languageInvalid') : undefined}
          trailing={code && !codeInvalid ? languageName(t.locale, code) : undefined}
        >
          {(ids) => (
            <TextInput {...ids} value={language} onChange={(event) => setLanguage(event.target.value)} maxLength={10} autoCapitalize="none" spellCheck={false} />
          )}
        </Field>
        <Field label={t('admin.plugins.description')}>
          {(ids) => <TextArea {...ids} rows={2} value={description} onChange={(event) => setDescription(event.target.value)} maxLength={500} />}
        </Field>
        {error ? <Notice tone="danger">{error}</Notice> : null}
      </form>
    </Modal>
  );
}

function WordDialog({
  card,
  busy,
  error,
  onClose,
  onSave,
}: {
  card: CardView | null;
  busy: boolean;
  /** Why the last try was refused. */
  error: string | null;
  onClose: () => void;
  onSave: (draft: Draft) => Promise<void>;
}) {
  const t = useT();
  const formId = useId();
  const [draft, setDraft] = useState<Draft>(
    card
      ? { word: card.word, forbiddenWords: card.forbiddenWords, difficulty: card.difficulty, category: card.category }
      : EMPTY_DRAFT
  );
  const [tried, setTried] = useState(false);
  const wordMissing = !draft.word.trim();
  const forbiddenMissing = parseForbidden(draft.forbiddenWords).length === 0;

  function submit(event: FormEvent) {
    event.preventDefault();
    setTried(true);
    if (!wordMissing && !forbiddenMissing) void onSave(draft);
  }

  return (
    <Modal
      open
      title={card ? t('admin.plugins.editWord', { word: card.word }) : t('admin.plugins.addWord')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="primary" disabled={busy}>
            {card ? t('common.save') : t('admin.plugins.add')}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} className="grid gap-4" noValidate>
        <Field label={t('admin.plugins.word')} error={tried && wordMissing ? t('admin.plugins.wordRequired') : undefined}>
          {(ids) => <TextInput {...ids} value={draft.word} onChange={(event) => setDraft({ ...draft, word: event.target.value })} maxLength={100} />}
        </Field>
        <Field
          label={t('admin.plugins.forbiddenWords')}
          hint={t('admin.plugins.forbiddenHint')}
          error={tried && forbiddenMissing ? t('admin.plugins.forbiddenRequired') : undefined}
        >
          {(ids) => (
            <TextInput
              {...ids}
              value={draft.forbiddenWords}
              onChange={(event) => setDraft({ ...draft, forbiddenWords: event.target.value })}
              placeholder={t('admin.plugins.forbiddenPlaceholder')}
            />
          )}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('admin.plugins.difficulty')}>
            {(ids) => (
              <Select {...ids} value={draft.difficulty} onChange={(event) => setDraft({ ...draft, difficulty: event.target.value })}>
                {Object.entries(DIFFICULTY_LABEL_KEYS).map(([value, key]) => (
                  <option key={value} value={value}>
                    {t(key)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('admin.plugins.category')}>
            {(ids) => <TextInput {...ids} value={draft.category} onChange={(event) => setDraft({ ...draft, category: event.target.value })} maxLength={60} />}
          </Field>
        </div>
        {error ? <Notice tone="danger">{error}</Notice> : null}
      </form>
    </Modal>
  );
}
