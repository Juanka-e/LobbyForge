'use client';

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Button, IconButton } from '@/components/ui/Button';
import { Notice } from '@/components/ui/Page';
import { FOCUS_RING } from '@/components/ui/styles';
import { useT } from '@/lib/i18n/client';
import {
  CENTERED,
  clampView,
  drawnSize,
  loadImage,
  MAX_ZOOM,
  renderCrop,
  type CropView,
} from '@/lib/image-crop';
import { Modal, ModalCancelButton, ModalPrimaryButton } from '../Modal';

/** What each picture is cut to. The server checks the size again. */
const TARGETS = {
  avatar: { aspect: 1, width: 512, maxMb: 10 },
  banner: { aspect: 3, width: 1620, maxMb: 10 },
} as const;

export const CROP_ACCEPT = 'image/png,image/jpeg,image/webp';

/**
 * Framing a new photo or banner: drag the picture (or use the arrow keys),
 * zoom and turn it. Opens with the file that was just chosen and hands
 * back the finished picture; `onSave` throws to keep the dialog open with
 * a reason.
 */
export function ImageCropModal({
  kind,
  file,
  onClose,
  onSave,
}: {
  kind: keyof typeof TARGETS;
  /** The chosen file; null keeps the dialog closed. */
  file: File | null;
  onClose: () => void;
  onSave: (dataUrl: string) => Promise<void>;
}) {
  const t = useT();
  const target = TARGETS[kind];
  const [chosen, setChosen] = useState<File | null>(file);
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [view, setView] = useState<CropView>(CENTERED);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const frame = useRef<HTMLDivElement | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const drag = useRef<{ x: number; y: number; from: CropView } | null>(null);

  useEffect(() => setChosen(file), [file]);

  useEffect(() => {
    setImage(null);
    setView(CENTERED);
    setError(null);
    if (!chosen) return;
    if (!CROP_ACCEPT.split(',').includes(chosen.type)) {
      setError(t('shell.imageEditor.wrongType'));
      return;
    }
    if (chosen.size > target.maxMb * 1024 * 1024) {
      setError(t('shell.imageEditor.tooLarge', { max: target.maxMb }));
      return;
    }
    let current = true;
    const url = URL.createObjectURL(chosen);
    loadImage(url)
      .then((loaded) => current && setImage(loaded))
      .catch(() => current && setError(t('shell.imageEditor.readFailed')));
    return () => {
      current = false;
      URL.revokeObjectURL(url);
    };
  }, [chosen, t, target.maxMb]);

  const source = image ? { width: image.naturalWidth, height: image.naturalHeight } : null;
  const size = source ? drawnSize(source, target.aspect, view) : null;
  const change = (next: CropView) => source && setView(clampView(source, target.aspect, next));

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!image) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, from: view };
  }
  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const width = frame.current?.clientWidth;
    if (!drag.current || !width) return;
    change({
      ...drag.current.from,
      x: drag.current.from.x + (event.clientX - drag.current.x) / width,
      y: drag.current.from.y + (event.clientY - drag.current.y) / width,
    });
  }
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = 0.02;
    const move: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const by = move[event.key];
    if (!by) return;
    event.preventDefault();
    change({ ...view, x: view.x + by[0], y: view.y + by[1] });
  }

  async function save() {
    if (!image) return;
    setSaving(true);
    setError(null);
    try {
      await onSave(renderCrop(image, target.aspect, view, target.width));
      onClose();
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={file !== null}
      onClose={() => !saving && onClose()}
      title={t(`shell.${kind}.title`)}
      description={t('shell.imageEditor.help')}
      size={kind === 'avatar' ? 'md' : 'xl'}
      footer={
        <>
          <ModalCancelButton onClick={onClose} disabled={saving} />
          <ModalPrimaryButton onClick={() => void save()} disabled={!image} loading={saving}>
            {t(`shell.${kind}.save`)}
          </ModalPrimaryButton>
        </>
      }
    >
      <div
        ref={frame}
        role="group"
        tabIndex={0}
        aria-label={t('shell.imageEditor.move')}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onKeyDown={onKeyDown}
        className={`relative mx-auto w-full touch-none select-none overflow-hidden rounded-lg bg-surface-container ${
          kind === 'avatar' ? 'aspect-square max-w-72' : 'aspect-[3/1]'
        } ${image ? 'cursor-grab active:cursor-grabbing' : ''} ${FOCUS_RING}`}
      >
        {image && size ? (
          // eslint-disable-next-line @next/next/no-img-element -- a local blob that was just picked
          <img
            src={image.src}
            alt=""
            draggable={false}
            className="pointer-events-none absolute max-w-none"
            style={{
              width: `${size.width * 100}%`,
              left: `${50 + view.x * 100}%`,
              top: `${50 + view.y * target.aspect * 100}%`,
              transform: `translate(-50%, -50%) rotate(${view.turns * 90}deg)`,
            }}
          />
        ) : null}
        {kind === 'avatar' ? (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 rounded-full ring-2 ring-white/80"
            style={{ boxShadow: '0 0 0 100vmax rgb(0 0 0 / 0.55)' }}
          />
        ) : null}
      </div>

      <div className="mt-4 flex items-center gap-1.5">
        <IconButton
          icon="remove"
          label={t('shell.imageEditor.zoomOut')}
          disabled={!image || view.zoom <= 1}
          onClick={() => change({ ...view, zoom: view.zoom - 0.2 })}
        />
        <input
          type="range"
          min={100}
          max={MAX_ZOOM * 100}
          value={Math.round(view.zoom * 100)}
          disabled={!image}
          aria-label={t('shell.imageEditor.zoomLevel')}
          onChange={(event) => change({ ...view, zoom: Number(event.target.value) / 100 })}
          className={`h-6 min-w-0 flex-1 cursor-pointer accent-primary disabled:opacity-50 ${FOCUS_RING}`}
        />
        <IconButton
          icon="add"
          label={t('shell.imageEditor.zoomIn')}
          disabled={!image || view.zoom >= MAX_ZOOM}
          onClick={() => change({ ...view, zoom: view.zoom + 0.2 })}
        />
        <span aria-hidden className="mx-1.5 h-5 w-px bg-border-subtle" />
        <IconButton
          icon="rotate_right"
          label={t('shell.imageEditor.rotateRight')}
          disabled={!image}
          onClick={() => change({ ...view, turns: (view.turns + 1) % 4, x: 0, y: 0 })}
        />
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <input
          ref={input}
          type="file"
          accept={CROP_ACCEPT}
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(event) => {
            const next = event.target.files?.[0];
            if (next) setChosen(next);
            event.target.value = '';
          }}
        />
        <Button size="sm" icon="upload" disabled={saving} onClick={() => input.current?.click()}>
          {t('shell.imageEditor.chooseAnother')}
        </Button>
        <p className="text-[0.8125rem] leading-5 text-text-muted">{t('shell.imageEditor.formats', { max: target.maxMb })}</p>
      </div>
      {error ? (
        <Notice tone="danger" className="mt-4">
          {error}
        </Notice>
      ) : null}
    </Modal>
  );
}
