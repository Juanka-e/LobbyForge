import { initialOf } from '@/lib/initial';
import { avatarTone } from '@/lib/avatar-tone';

/**
 * A person's round avatar: their photo, or their initial on their own
 * colour (lib/avatar-tone.ts). Decorative — the name is always next to it.
 *
 * Usable from server and client components: the locale (it cases the
 * initial) comes in as a prop.
 */
export function Avatar({
  userId,
  name,
  avatarUrl,
  locale,
  size = 32,
  className = '',
}: {
  /** Picks the colour; a name is used when there is no id. */
  userId?: string | null;
  name: string;
  avatarUrl?: string | null;
  locale: string;
  size?: number;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      data-avatar
      className={`grid flex-none select-none place-items-center overflow-hidden rounded-full font-semibold leading-none text-white ${className}`}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(10, Math.round(size * 0.42)),
        backgroundColor: avatarUrl ? undefined : avatarTone(userId || name),
      }}
    >
      {avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- same-origin avatar route or a validated data URL
        <img src={avatarUrl} alt="" className="size-full object-cover" />
      ) : (
        initialOf(name, { locale })
      )}
    </span>
  );
}
