"""Rebuild supplemental skills for teaching items that lack a canonical skill record.

Usage: python3 -I rebuild.py <repo-root> [--write]
"""
import json, re, sys

root = sys.argv[1]
write = '--write' in sys.argv
items = json.load(open(f'{root}/data/items.json'))
canon = json.load(open(f'{root}/data/skills.json'))
supp = json.load(open(f'{root}/data/skills-supplemental.json'))

TEACH_RANKED = re.compile(r'^Teaches (?:you )?(.+?) Rank (\d+)[.!]?\s*(.*)$', re.S)
TEACH_CORE = re.compile(r'^Teaches ([^.]+)\.\s*(.*)$', re.S)


def key(name, rank):
    return (name.lower(), rank)


canon_keys = {key(s['name'], s['rank']) for s in canon}
canon_names = {s['name'].lower() for s in canon}


def resolve(name, rank):
    """Return the canonical-matching key for a taught name, or None."""
    for n in (name, f'{name} Teleport'):
        if rank is None:
            if n.lower() in canon_names:
                return n
        elif key(n, rank) in canon_keys:
            return n
    return None


def num(s):
    return int(s.replace(',', ''))


def amount(s):
    s = s.replace('–', '-')
    if '-' in s:
        a, b = s.split('-')
        return {'Range': {'min': num(a), 'max': num(b)}}
    return {'Fixed': num(s)}


STATS = {
    'hp': 'Max health', 'health': 'Max health', 'max health': 'Max health',
    'armor': 'Armor', 'attack power': 'Attack power', 'crit': 'Crit',
    'stamina': 'Stamina', 'strength': 'Strength', 'agility': 'Agility',
    'intellect': 'Intellect',
}
N = r'(\d[\d,]*(?:\s*[-–]\s*\d[\d,]*)?)'


def parse_components(text):
    comps, unparsed = [], []
    t = text
    PER = r'(?:heals you for|heal for|gain|regen|restore)s?'
    m = re.search(r'(?:increases attack speed by|reduces the time between attacks by) (\d+(?:\.\d+)?)(?: seconds)?', t, re.I)
    if m:
        comps.append({'TimedStatModifier': {'stat': 'Attack speed', 'value': -round(float(m.group(1)) * 1000)}})
    t = re.sub(r'(\d+)% crit', r'\1 Crit', t, flags=re.I)
    for m in re.finditer(rf'{PER}\s+{N}\s*(HP|health|energy)?\s+every (\d+) seconds', t, re.I):
        res = 'Energy' if (m.group(2) or '').lower() == 'energy' else 'Health'
        comps.append({'Periodic': {'resource': res, 'direction': 'Gain',
                                   'amount': amount(m.group(1).replace(' ', '')),
                                   'interval_seconds': int(m.group(3))}})
    t2 = re.sub(rf'{PER}\s+{N}\s*(HP|health|energy)?\s+every \d+ seconds', ' ', t, flags=re.I)
    # "Gain 5,000 HP, 14,000 Armor and 400 Attack Power"; "increase Attack Power by 700"
    for m in re.finditer(r'(?:gain|and|,)\s+(\d[\d,]*)\s+(max health|attack power|hp|health|armor|crit|stamina|strength|agility|intellect)\b', t2, re.I):
        comps.append({'TimedStatModifier': {'stat': STATS[m.group(2).lower()], 'value': num(m.group(1))}})
    for m in re.finditer(r'increase (attack power|armor|crit|max health) by (\d[\d,]*)', t2, re.I):
        comps.append({'TimedStatModifier': {'stat': STATS[m.group(1).lower()], 'value': num(m.group(2))}})
    return comps


def duration(text):
    m = re.search(r'for (\d+) (minutes?|seconds?)\b', text) or re.search(r'duration: (\d+) (minutes?|seconds?)', text)
    if not m:
        return None, None
    n = int(m.group(1))
    secs = n * 60 if m.group(2).startswith('minute') else n
    return {'Seconds': float(secs)}, f'{n} {m.group(2)}'


def build(item, name, rank, rest, kind):
    req = item['requirements']
    attrs = [{'attribute': a.title(), 'amount': req[a], 'value': str(req[a])}
             for a in ('stamina', 'strength', 'agility', 'intellect') if req.get(a) is not None]
    if item.get('rebirth'):
        attrs.append({'attribute': 'Progression', 'amount': None, 'value': 'Rebirth'})
    if item.get('ascension'):
        attrs.append({'attribute': 'Progression', 'amount': None, 'value': 'Ascension'})
    facts = [{'label': 'Rank', 'value': str(rank)}]
    if req.get('level') is not None:
        facts.append({'label': 'Level requirement', 'value': str(req['level'])})
    dur, dur_text = (None, None)
    if kind == 'Teleport':
        effect = {'effect_type': 'Teleport', 'details': rest, 'components': ['Teleport']}
        dur = 'NoTimedDuration'
    else:
        dur, dur_text = duration(rest)
        comps = parse_components(rest)
        if not comps:
            comps.append({'Unknown': {'text': rest}})
        if kind == 'Pet effect':
            comps.append('Pet')
        effect = {'effect_type': kind, 'details': rest, 'components': comps}
    if dur_text:
        facts.append({'label': 'Duration', 'value': dur_text})
    return {'name': name, 'slug': item['slug'], 'rank': rank, 'quick_facts': facts,
            'level_requirement': req.get('level'), 'attribute_requirements': attrs,
            'cast_time': None, 'duration': dur, 'cooldown': None, 'energy_cost': None,
            'effects': [effect]}


# 1. Drop supplemental records that canonical data now covers.
kept, retired = [], []
for s in supp:
    (retired if key(s['name'], s['rank']) in canon_keys else kept).append(s)
supp_keys = {key(s['name'], s['rank']) for s in kept}
supp_slugs = {s['slug'] for s in kept}

# 2. Find teaching items with no skill and rebuild.
added, unresolved = [], []
for item in items:
    d = item.get('description') or ''
    if not d.startswith('Teaches'):
        continue
    m = TEACH_RANKED.match(d)
    if m:
        name, rank, rest = m.group(1), int(m.group(2)), m.group(3).strip()
    else:
        m = TEACH_CORE.match(d)
        if not m:
            unresolved.append((item['slug'], d[:100]))
            continue
        name, rank, rest = m.group(1), None, m.group(2).strip()
    if resolve(name, rank) or item['slug'] in supp_slugs or key(name, rank) in supp_keys:
        continue
    if rank is None:
        unresolved.append((item['slug'], d[:100]))
        continue
    if name.startswith('Pet '):
        kind = 'Pet effect'
    elif name.endswith('Teleport') or 'teleport' in item['slug']:
        kind = 'Teleport'
        if not name.endswith('Teleport'):
            name = f'{name} Teleport'
    else:
        kind = 'Timed effect'
    rec = build(item, name, rank, rest, kind)
    added.append(rec)
    supp_keys.add(key(name, rank))

print('retired (now canonical):', [s['slug'] for s in retired])
print('unresolved teaching items:')
for u in unresolved:
    print('  ', u)
print('added:', len(added))
for a in added:
    print(json.dumps(a))

if write:
    out = sorted(kept + added, key=lambda s: s['slug'])
    with open(f'{root}/data/skills-supplemental.json', 'w') as f:
        json.dump(out, f, indent=2)
        f.write('\n')
    print('wrote', len(out), 'records')
