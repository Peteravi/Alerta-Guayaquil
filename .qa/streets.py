"""python streets.py ecuador-latest.osm.pbf  (requires pip install osmium)"""
from pathlib import Path
from collections import defaultdict, Counter
from itertools import combinations
import gzip, json, sys, osmium

def inside(p):
    return p.valid() and -2.40 <= p.lat <= -1.95 and -80.15 <= p.lon <= -79.80

streets = defaultdict(list)
aliases = defaultdict(set)
junctions = defaultdict(set)
positions = {}
districts = []
houses = set()
reader = osmium.FileProcessor(sys.argv[1]).with_locations().with_filter(
    osmium.filter.KeyFilter('highway','addr:housenumber','place'))
for obj in reader:
    if obj.is_node():
        if not inside(obj.location):
            continue
        lat, lng = obj.location.lat, obj.location.lon
    elif obj.is_way() and len(obj.nodes):
        if not inside(obj.nodes[0].location):
            continue
        point = obj.nodes[len(obj.nodes)//2].location
        if not inside(point):
            continue
        lat, lng = point.lat, point.lon
    else:
        continue
    t = obj.tags
    name = (t.get('name') or '').strip()
    if name and t.get('place') in ('suburb','quarter','neighbourhood','village','town','hamlet','city','locality'):
        districts.append((name,lat,lng))
    if t.get('addr:street') and t.get('addr:housenumber'):
        houses.add((t['addr:street'],t['addr:housenumber'],lat,lng))
    if not obj.is_way() or not name or not t.get('highway') or t.get('highway') in ('construction','proposed'):
        continue
    for key in ('alt_name','old_name','short_name','official_name','name:es','loc_name'):
        if t.get(key) and t[key]!=name:
            aliases[name].add(t[key])
    for n in obj.nodes:
        if inside(n.location):
            pos=(n.location.lat,n.location.lon)
            streets[name].append(pos)
            junctions[n.ref].add(name)
            positions[n.ref]=pos

areas=defaultdict(list)
def cell(lat,lng):
    return int(lat*50),int(lng*50)
for name,lat,lng in districts:
    a,b=cell(lat,lng)
    for x in range(a-1,a+2):
        for y in range(b-1,b+2):
            areas[x,y].append((name,lat,lng))
def area(lat,lng):
    dist,label=min((((lat-x)**2+(lng-y)**2,n) for n,x,y in areas[cell(lat,lng)]),default=(1,''))
    return label if dist<0.00025 else ''
rows=[]
def add(kind,name,extra,lat,lng):
    rows.append([kind,name,extra,round(lat,6),round(lng,6),area(lat,lng) if kind!=2 else ''])
for name,points in streets.items():
    pieces=defaultdict(list)
    for lat,lng in points:
        pieces[area(lat,lng),int(lat*80),int(lng*80)].append((lat,lng))
    for points in pieces.values():
        # Use an actual road node, not a geometric center off the road.
        add(0,name,'',*sorted(points)[len(points)//2])
for ref,names in junctions.items():
    if len(names)>1:
        for first,second in combinations(sorted(names),2):
            add(3,first,second,*positions[ref])
for row in sorted(houses):
    add(1,*row)
for name,lat,lng in districts:
    add(2,name,'',lat,lng)
data=dict(rows=rows,aliases={k:sorted(v) for k,v in aliases.items()},source='© OpenStreetMap contributors, ODbL 1.0 via Geofabrik',timestamp=reader.header.get('osmosis_replication_timestamp'))
out=Path(__file__).resolve().parents[1]/'frontend'/'streets.bin'
if len(streets)<100:
    raise ValueError('Extracto incompleto')
out.write_bytes(gzip.compress(json.dumps(data,ensure_ascii=False,separators=(',',':')).encode(),mtime=0))
print(Counter(row[0] for row in rows),len(streets),out.stat().st_size,data['timestamp'])
print([n for n in streets if 'octubre' in n.lower() or 'boyac' in n.lower()][:15])
print([r[:3] for r in rows if r[0]==1][:8])
