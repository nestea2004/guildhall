import { CLASS_COLORS, QUALITY_COLORS, timeAgo } from '@/lib/format';

export type MainCharacter = {
  name: string;
  level: number | null;
  class_name: string | null;
  race_name: string | null;
  guild_name: string | null;
  avatar?: string | null;
} | null;

function Avatar({ src, name, size = 44 }: { src?: string | null; name: string; size?: number }) {
  if (src) return <img className="avatar" src={src} alt="" width={size} height={size} />;
  return (
    <div className="avatar avatar-fallback" style={{ width: size, height: size }} aria-hidden>
      {name.charAt(0)}
    </div>
  );
}

/** Small character line shown under a poster's name. */
export function CharacterBadge({ c }: { c: MainCharacter }) {
  if (!c) return null;
  const color = (c.class_name && CLASS_COLORS[c.class_name]) || 'var(--text)';
  return (
    <div className="char-badge">
      <Avatar src={c.avatar} name={c.name} size={36} />
      <div>
        <div style={{ color, fontWeight: 600 }}>{c.name}</div>
        <div className="muted small">
          {c.level ? `Lv ${c.level} ` : ''}
          {[c.race_name, c.class_name].filter(Boolean).join(' ')}
        </div>
        {c.guild_name && <div className="muted small">&lt;{c.guild_name}&gt;</div>}
      </div>
    </div>
  );
}

type Item = { slot: string; name: string; quality: string; item_level: number | null; enchants: string[] };

export type ArmoryCharacter = {
  id: number;
  name: string;
  level: number | null;
  class_name: string | null;
  race_name: string | null;
  guild_name: string | null;
  faction?: string | null;
  achievement_points?: number | null;
  is_main: boolean;
  fetched_at: string | null;
  media: Record<string, string> | null;
  equipment: Item[] | null;
};

/** Full armory card for a profile page. */
export function ArmoryCard({ c }: { c: ArmoryCharacter }) {
  const color = (c.class_name && CLASS_COLORS[c.class_name]) || 'var(--text)';
  const portrait = c.media?.['main-raw'] || c.media?.main || c.media?.inset;
  return (
    <article className="card armory">
      <header className="armory-head">
        <Avatar src={c.media?.avatar} name={c.name} size={56} />
        <div>
          <h3 style={{ color, margin: 0 }}>
            {c.name} {c.is_main && <span className="pill">Main</span>}
          </h3>
          <div className="muted">
            {c.level ? `Level ${c.level} ` : ''}
            {[c.race_name, c.class_name].filter(Boolean).join(' ')}
            {c.faction ? ` · ${c.faction}` : ''}
          </div>
          {c.guild_name && <div className="muted">&lt;{c.guild_name}&gt;</div>}
        </div>
      </header>
      {portrait && <img className="portrait" src={portrait} alt={`${c.name}'s character model`} />}
      {c.equipment && c.equipment.length > 0 ? (
        <ul className="gear">
          {c.equipment.map((it, i) => (
            <li key={i}>
              <span className="muted slot">{it.slot}</span>
              <div>
                <span style={{ color: QUALITY_COLORS[it.quality] || 'inherit' }}>{it.name}</span>
                {it.item_level ? <span className="muted small"> · {it.item_level}</span> : null}
                {it.enchants.length > 0 && <div className="enchant small">{it.enchants.join(', ')}</div>}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">No gear data yet.</p>
      )}
      <footer className="muted small">
        {c.achievement_points ? `${c.achievement_points} achievement points · ` : ''}
        Armory updated {timeAgo(c.fetched_at)} (refreshes after you log out of the game)
      </footer>
    </article>
  );
}
