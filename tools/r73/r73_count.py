# R73 (Claude) independent figure counter: maximal-line graph. Counts triangles, squares, rectangles in a figure made of straight segments.
from fractions import Fraction as F
from itertools import combinations
def _norm(segs):
    segs = [tuple(map(F, s)) for s in segs]
    # group by supporting line, merge overlapping/touching intervals
    lines = {}
    for x1, y1, x2, y2 in segs:
        a, b = y2 - y1, x1 - x2; c = a * x1 + b * y1
        g = next(v for v in (a, b) if v != 0); a, b, c = a / g, b / g, c / g
        t = (lambda x, y: x) if b != 0 else (lambda x, y: y)
        lo, hi = sorted([(t(x1, y1), (x1, y1)), (t(x2, y2), (x2, y2))])
        lines.setdefault((a, b, c), []).append((lo, hi))
    out = []
    for k, iv in lines.items():
        iv.sort()
        cur = list(iv[0])
        for lo, hi in iv[1:]:
            if lo[0] <= cur[1][0]:
                if hi[0] > cur[1][0]: cur[1] = hi
            else: out.append((cur[0][1], cur[1][1])); cur = [lo, hi]
        out.append((cur[0][1], cur[1][1]))
    return out
def count(segs):
    L = _norm(segs)
    def inter(s, t):
        (x1, y1), (x2, y2) = s; (x3, y3), (x4, y4) = t
        d = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4)
        if d == 0: return None
        u = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / d; v = -((x1 - x2) * (y1 - y3) - (y1 - y2) * (x1 - x3)) / d
        if 0 <= u <= 1 and 0 <= v <= 1: return (x1 + u * (x2 - x1), y1 + u * (y2 - y1))
    on = [set([s[0], s[1]]) for s in L]
    for i, j in combinations(range(len(L)), 2):
        p = inter(L[i], L[j])
        if p: on[i].add(p); on[j].add(p)
    pts = sorted(set().union(*on))
    idx = {p: k for k, p in enumerate(pts)}
    conn = set()
    for s in on:
        for p, q in combinations(s, 2): conn.add((idx[p], idx[q])); conn.add((idx[q], idx[p]))
    nb = {k: set() for k in range(len(pts))}
    for a, b in conn: nb[a].add(b)
    col = lambda a, b, c: (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) == 0
    tri = sum(1 for a in nb for b in nb[a] if b > a for c in nb[b] if c > b and c in nb[a] and not col(pts[a], pts[b], pts[c]))
    sq = rect = 0
    for a in nb:
        for b in nb[a]:
            for c in nb[b]:
                if c == a: continue
                pa, pb, pc = pts[a], pts[b], pts[c]
                v1 = (pa[0] - pb[0], pa[1] - pb[1]); v2 = (pc[0] - pb[0], pc[1] - pb[1])
                if v1[0] * v2[0] + v1[1] * v2[1] != 0: continue
                pd = (pa[0] + pc[0] - pb[0], pa[1] + pc[1] - pb[1])
                d = idx.get(pd)
                if d is None or d not in nb[a] or d not in nb[c]: continue
                rect += 1
                if v1[0] ** 2 + v1[1] ** 2 == v2[0] ** 2 + v2[1] ** 2: sq += 1
    return {'triangles': tri, 'squares': sq // 8, 'rectangles': rect // 8}
