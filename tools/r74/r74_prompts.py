# R74 (Claude): writes the web-Gemini prompt files for exam-level mixed-difficulty sets (Math + Reasoning).
import random, os, sys
OUT = sys.argv[1] if len(sys.argv) > 1 else 'out'; os.makedirs(OUT, exist_ok=True)
# code, app folder (leaf), chapter name, types students must meet (SSC CGL/CHSL/MTS + WBCS/WBPSC/WBP + RRB)
M = [
 ('M01','1. Percentage','Percentage','basic % of number; % more/less than; successive change & net effect; price-consumption-expenditure; population/depreciation; election (invalid votes, margin); exam pass/fail marks; income-expenditure-savings; fresh/dry fruit & water %; salt/acid solution %; salesman commission'),
 ('M02','2. Profit & Loss','Profit & Loss','CP/SP/profit %; ratio of CP:SP; cost of x = SP of y; buy a for ₹b sell c for ₹d; two articles same SP (one profit one loss); profit on SP; dishonest dealer false weight (with/without discount); "had he sold for ₹x more"; selling part at different %; successive sale chain (manufacturer-wholesaler-retailer); overhead/repair cost'),
 ('M03','15. Discount & Marked Price','Discount & Marked Price','single/successive discounts; equivalent discount; MP above CP for desired profit after discount; buy x get y free; discount + profit to find MP; two successive discount schemes comparison; discount in ₹ and %; sales-tax/GST on discounted price'),
 ('M04','7. Simple Interest - SI','Simple Interest','basic SI; rate/time from SI; sum doubles/triples; different rates for parts of sum; instalments under SI; SI vs amount; change of rate effect'),
 ('M05','8. Compound Interest - CI','Compound Interest','CI annual/half-yearly/quarterly; CI–SI difference for 2 & 3 years; sum becomes n times; successive years amounts; instalments under CI; rate from amounts of 2 consecutive years; population growth with CI'),
 ('M06','3. Ratio & Proportion','Ratio & Proportion','ratio of mixtures of ratios; mean/third/fourth proportional; compounded/duplicate ratios; coins in a bag; incomes-expenditures ratio; adding to make ratio; salary/number change in ratio; age-ratio type'),
 ('M07','5. Partnership','Partnership','capital × time; partner joins/leaves later; working partner salary; profit share from ratio of investments; changing capital mid-year; compound partnership ratios'),
 ('M08','4. Mixture & Alligation','Mixture & Alligation','alligation rule; mixing two kinds of rice/tea for target price; milk-water replacement (repeated); two vessels mixed; selling mixture at profit; alcohol concentration; adding water to change ratio'),
 ('M09','6. Average','Average','basic average; new person replaces one; average after inclusion/exclusion; average of consecutive numbers; cricket batting/bowling average; average speed; wrong value noted; average age with teacher; first/last overlapping groups'),
 ('M10','9. Time & Work','Time & Work','A, B together; efficiency %; work and wages; A leaves after x days; alternate days; men-women-children; MDH formula with hours; work done and remaining; negative work'),
 ('M11','10. Pipes & Cisterns','Pipes & Cisterns','two fill one empty; leak; pipes opened alternately; pipe closed after x minutes; capacity in litres; efficiency ratio of pipes'),
 ('M12','11. Time, Speed & Distance','Time, Speed & Distance','average speed; late/early with changed speed; relative speed meeting; chasing thief/police; km/h ↔ m/s; journey parts by different modes; stoppage time per hour'),
 ('M13','17. Problems on Trains','Problems on Trains','crossing pole/man/platform; two trains opposite/same direction; train crossing a moving man; bridge length; trains meeting and time after meeting (√ formula)'),
 ('M14','12. Boat & Stream','Boat & Stream','downstream/upstream speeds; speed of stream from times; to and fro time; ratio of times; rowing distance against stream'),
 ('M15','14. Races & Circular Track','Races & Circular Track','A beats B by distance/time; dead heat; start given; circular track first meeting at start point (LCM); meeting points count; three runners'),
 ('M16','16. Problems on Ages','Problems on Ages','present ratio and future ratio; sum of ages of family; father-son ages; age difference twice/half; average age change'),
 ('M17','Problems on Numbers','Problems on Numbers','two-digit numbers & reversed digits; sum/difference/product of numbers; consecutive numbers; fractions; numbers with given HCF/LCM; divisibility count in a range'),
 ('M18','13. LCM & HCF','LCM & HCF','HCF/LCM of numbers & fractions; least number leaving remainders; greatest number dividing with same remainder; bells tolling together; product = HCF × LCM; tiles/rooms largest tile'),
 ('M19','1. Divisibility Rules & Remainders','Divisibility & Remainders','divisibility by 8, 9, 11, 12, 24, 72; missing digits for divisibility; remainder theorem for large powers; remainder of sums/products; Fermat/cyclicity style remainders'),
 ('M20','2. Unit Digit & Last Two Digits','Unit Digit & Last Two Digits','unit digit of powers & products; cyclicity of 2,3,7,8; last two digits of powers; unit digit of factorial sums'),
 ('M21','3. Number of Zeroes & Factors','Zeroes & Factors','trailing zeros of n!; number of factors; sum of factors; even/odd factors; number of ways to write as product'),
 ('M22','6. Surds, Indices & Simplification','Surds, Indices & Simplification','BODMAS with fractions & brackets; rationalisation; comparing surds; √ of expressions; indices equations; approximate values; recurring decimals'),
 ('M23','1. Basic Identities & Expansions','Algebra: Identities','(a±b)², (a±b)³, a³±b³ with conditions; a+b+c=0 results; a²+b²+c² from a+b+c and ab+bc+ca; factorisation; value of expressions'),
 ('M24','2. Reciprocal Equations: x + 1/x','Algebra: x + 1/x','x+1/x → x²+1/x², x³+1/x³, x⁴+1/x⁴, x⁵…; x−1/x; x²−3x+1=0 type; higher powers with x+1/x = √3 etc.'),
 ('M25','3. Quadratic Equations & Roots','Algebra: Quadratics','nature of roots; sum & product of roots; α²+β², 1/α+1/β; forming equation; common root; maximum/minimum value of quadratic'),
 ('M26','4. Linear Equations & Systems','Algebra: Linear Equations','two-variable equations; consistency (unique/no/infinite solutions); word problems; graph intersection with axes; area of triangle by lines'),
 ('M27','1. Triangles','Geometry: Triangles','centroid/incentre/circumcentre/orthocentre angles; angle bisector theorem; similar triangles & area ratio; Pythagoras & triplets; medians; equilateral triangle results; exterior angle'),
 ('M28','3. Circles & Tangents','Geometry: Circles','angles in same segment; cyclic quadrilateral; tangent–radius; length of tangent; two circles common tangents; chord distance from centre; intersecting chords/secant-tangent'),
 ('M29','2. Quadrilaterals & Rhombus','Geometry: Quadrilaterals & Polygons','parallelogram/rhombus/trapezium properties; diagonals of rhombus; interior/exterior angles of polygons; number of diagonals; regular polygon side count'),
 ('M30','4. Lines, Angles & Transversals','Geometry: Lines & Angles','parallel lines with transversal; complementary/supplementary; angle between bisectors; zig-zag angle problems'),
 ('M31','6. Coordinate Geometry','Coordinate Geometry','distance; section formula; midpoint; slope & line equation; area of triangle by coordinates; collinearity; intercepts; reflection of point'),
 ('M32','1. 2D: Triangles & Circles','Mensuration 2D','area/perimeter of triangles (Heron); equilateral triangle area; circle, sector, arc, ring area; wheel revolutions; inscribed/circumscribed circle'),
 ('M33','2. 2D: Quadrilaterals & Polygons','Mensuration 2D: Quadrilaterals','rectangle/square path & cost; rhombus by diagonals; trapezium; % change in area; regular hexagon area; field fencing'),
 ('M34','3. 3D: Cube & Cuboid','Mensuration 3D: Cube & Cuboid','volume/TSA/LSA; diagonal; melting & recasting; painted cube small cubes; water tank capacity; % change in volume'),
 ('M35','4. 3D: Cylinder & Cone','Mensuration 3D: Cylinder & Cone','volume/CSA/TSA; cone from sector; recasting cylinder to cones; hollow pipe; ratio of volumes; frustum basics'),
 ('M36','5. 3D: Sphere & Hemisphere','Mensuration 3D: Sphere','volume/surface; melting spheres into smaller; hemispherical bowl; sphere in cylinder/cube; % change in radius'),
 ('M37','1. Trigonometric Ratios & Angles','Trigonometry: Ratios & Values','standard angle values; complementary angles; sinθ given find others; quadrant-free SSC simplification; θ from equations (0–90°)'),
 ('M38','2. Trigonometric Identities & Simplification','Trigonometry: Identities','sin²+cos², sec²−tan², cosec²−cot²; secθ+tanθ = k; (1+sin)/(cos) forms; value of expressions with conditions'),
 ('M39','3. Heights & Distances','Heights & Distances','angle of elevation/depression; two points same side; tower & building; shadow; moving towards tower; √3 = 1.732 numeric'),
 ('M40','4. Maxima & Minima of Trigonometric Functions','Trigonometry: Max & Min','a sinθ + b cosθ range; a sin²θ + b cos²θ; a sin²θ + b cosec²θ (careful when b > a); sinθ·cosθ max; tan²+cot² min'),
]
R = [
 ('R01','1. Blood Relations (রক্তের সম্পর্ক)','Blood Relations','direct statements; pointing to a photograph; coded relations (+, −, ×, ÷ / symbols); family tree puzzles with 6–8 members; gender ambiguity questions ("cannot be determined")'),
 ('R02','2. Coding & Decoding (কোডিং ও ডিকোডিং)','Coding & Decoding','letter shift (+/−, mixed); reverse/opposite letters; letter → number (place value, sum, product); word → number; sentence coding (common words); conditional coding; new SSC 2024 "letter cluster + number" pattern'),
 ('R03','3. Direction & Distance (দিক ও দূরত্ব)','Direction & Distance','shortest distance from start; final direction; turns left/right with degrees; shadow-based direction (morning/evening); coded directions (A # B means…); multiple people relative positions'),
 ('R04','5. Clock & Calendar (ঘড়ি ও ক্যালেন্ডার)','Clock & Calendar','angle between hands; times hands coincide/opposite/right angle; mirror image of clock; gaining/losing clock correct time; day of the week for a date; odd days; same calendar year; leap year rules'),
 ('R05','6. Ranking & Seating Arrangement (ক্রম ও বসার ব্যবস্থা)','Ranking & Seating','rank from top/bottom & total; interchange of positions; linear seating (facing north/south, both); circular seating (centre facing, mixed); floor/day/box puzzles; comparison ranking (tallest/heaviest)'),
 ('R06','7. Number & Alphabet Series (সংখ্যা ও বর্ণমালা শ্রেণী)','Series','number series (two-level difference, ×+ patterns, squares/cubes, alternate); wrong term; letter series; letter-cluster series; alphanumeric series & position questions'),
 ('R07','8. Analogy & Classification (সাদৃশ্য ও শ্রেণীবিভাগ)','Analogy & Classification','number analogy (triads, pairs); letter-cluster analogy; word analogy; number-pair odd one out; letter-cluster odd one out; word/meaning odd one out; SSC "set of numbers like (13, 22, 31)" pattern'),
 ('R08','10. Mathematical Operations (গাণিতিক প্রক্রিয়া ও অসমতা)','Math Operations & Inequalities','symbol substitution; interchange of signs/numbers to balance; which two signs to interchange; direct inequalities; coded inequalities; "if A $ B means…" relations'),
 ('R09','Syllogism','Syllogism','2–3 statements with conclusions; possibility cases; either-or; "only a few"; statement–conclusion with Venn reasoning'),
 ('R10','14. Critical Reasoning: Statements & Assumptions (বিবৃতি, যুক্তি ও সিদ্ধান্ত)','Statements & Conclusions','statement & assumption; statement & conclusion; course of action; strong/weak argument; cause & effect; inference from passage'),
 ('R11','15. Missing Number & Matrix (লুপ্ত সংখ্যা ও ম্যাট্রিক্স)','Missing Number','row/column operations in a 3×3 matrix written as text rows; group of numbers relation; triangle/circle number patterns written as text "(8, 3, 5) → 64"'),
 ('R12','16. Word Formation & Dictionary Order (শব্দ গঠন ও অভিধান ক্রম)','Word Formation & Alphabet Test','dictionary order of 4–5 words; word that cannot be formed from given letters; meaningful word from jumbled letters; letter positions (7th to the right of 15th from left); pairs of letters with same gap as in alphabet'),
 ('R13','9. Venn Diagram (ভেন চিত্র)','Venn Diagram (text)','which diagram represents three classes (answer as relation description written in words, e.g. "one inside another, third separate"); minimum/maximum logic; numerical Venn with text data (sets with only/both counts)'),
]

TYPES = {c: t for c, f, n, t in M + R}; NAME = {c: n for c, f, n, t in M + R}
TSD = 'M12T'
NAME[TSD] = 'Time, Speed & Distance (incl. Trains, Boat & Stream, Races)'
TYPES[TSD] = '; '.join(TYPES[x] for x in ['M12', 'M13', 'M14', 'M15'])
# ---- Mixed chapter tests (30 Qs): pairs, then triples, then fours (+2 full mocks). Percentage+P&L and Ratio+Partnership already exist.
MIX = [  # code, title, chapter codes
 ('X01', 'SI + CI', ['M04', 'M05']), ('X02', 'Average + Ages', ['M09', 'M16']), ('X03', 'Time & Work + Pipes & Cisterns', ['M10', 'M11']),
 ('X04', 'Time, Speed & Distance (full: TSD, Trains, Boat, Races)', ['M12', 'M13', 'M14', 'M15']), ('X05', 'Mixture & Alligation + Ratio', ['M08', 'M06']),
 ('X06', 'Discount + Profit & Loss', ['M03', 'M02']), ('X07', 'LCM & HCF + Problems on Numbers', ['M18', 'M17']),
 ('X08', 'Divisibility & Remainders + Unit Digit & Zeroes', ['M19', 'M20', 'M21']), ('X09', 'Surds, Indices & Simplification + AP/GP', ['M22']),
 ('X10', 'Algebra: Identities + x + 1/x', ['M23', 'M24']), ('X11', 'Algebra: Quadratics + Linear Equations', ['M25', 'M26']),
 ('X12', 'Geometry: Triangles + Lines & Angles', ['M27', 'M30']), ('X13', 'Geometry: Circles + Quadrilaterals & Polygons', ['M28', 'M29']),
 ('X14', 'Mensuration 2D + Coordinate Geometry', ['M32', 'M33', 'M31']), ('X15', 'Mensuration 3D (Cube, Cuboid, Cylinder, Cone, Sphere)', ['M34', 'M35', 'M36']),
 ('X16', 'Trigonometry: Ratios + Identities', ['M37', 'M38']), ('X17', 'Heights & Distances + Trigonometric Max & Min', ['M39', 'M40']),
 ('Y01', 'Percentage + Profit & Loss + Discount', ['M01', 'M02', 'M03']), ('Y02', 'SI + CI + Average', ['M04', 'M05', 'M09']),
 ('Y03', 'Ratio + Partnership + Mixture', ['M06', 'M07', 'M08']), ('Y04', 'Time & Work + Pipes + Time & Distance', ['M10', 'M11', 'M12', 'M13']),
 ('Y05', 'Ages + Numbers + LCM & HCF', ['M16', 'M17', 'M18']), ('Y06', 'Number System (Divisibility, Unit Digit, Surds)', ['M19', 'M20', 'M22']),
 ('Y07', 'Algebra (Identities, x + 1/x, Quadratics)', ['M23', 'M24', 'M25']), ('Y08', 'Geometry (Triangles, Circles, Quadrilaterals)', ['M27', 'M28', 'M29']),
 ('Y09', 'Mensuration 2D + 3D + Coordinate Geometry', ['M32', 'M34', 'M35', 'M31']), ('Y10', 'Trigonometry (Identities, Heights, Max & Min)', ['M38', 'M39', 'M40']),
 ('Z01', 'Percentage + P&L + SI/CI + Average', ['M01', 'M02', 'M05', 'M09']), ('Z02', 'Ratio/Mixture + Ages + Time & Work + Time & Distance', ['M06', 'M16', 'M10', 'M12']),
 ('Z03', 'Number System + Simplification + Algebra + LCM', ['M19', 'M22', 'M23', 'M18']), ('Z04', 'Geometry + Mensuration + Coordinate + Trigonometry', ['M27', 'M35', 'M31', 'M38']),
 ('Z05', 'Full Arithmetic Mock', ['M01', 'M02', 'M03', 'M05', 'M06', 'M09', 'M10', 'M12', 'M13', 'M16']),
 ('Z06', 'Full Advanced Math Mock', ['M19', 'M22', 'M23', 'M24', 'M27', 'M28', 'M32', 'M35', 'M38', 'M39']),
]
def pattern(seed, n, mix, max_hard_run):
    r = random.Random(seed)
    while True:
        lv = [l for l, k in mix for _ in range(k)]; r.shuffle(lv)
        if lv[0] == 'hard' or any(lv[i:i + max_hard_run + 1] == ['hard'] * (max_hard_run + 1) for i in range(n)): continue
        if any(lv[i] == lv[i + 1] == lv[i + 2] == lv[i + 3] for i in range(n - 3)): continue
        ans = list('ABCD' * 8)[:n]; r.shuffle(ans)
        if any(ans[i] == ans[i + 1] == ans[i + 2] for i in range(n - 2)): continue
        return lv, ans
HARD_MIX = [('easy', 5), ('moderate', 8), ('hard', 12)]          # chapter "Hard Level" set, 25 Qs
TEST_MIX = [('easy', 12), ('moderate', 11), ('hard', 7)]         # mixed chapter test, 30 Qs
HEAD = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'r74_head.md'), encoding='utf-8').read()
def chapter_block(code):
    lv, ans = pattern('H' + code, 25, HARD_MIX, 2)
    out = [f"\n### Set {code} — {NAME[code]} — HARD LEVEL (25 questions)", f"Types to cover (2–3 questions each, all types): {TYPES[code]}.", "", "| q | level | answer |", "|---|---|---|"]
    return out + [f"| {i+1} | {lv[i]} | {ans[i]} |" for i in range(25)]
def mix_block(code, title, chs):
    lv, ans = pattern('X' + code, 30, TEST_MIX, 1)
    r = random.Random('C' + code); chap = [chs[i % len(chs)] for i in range(30)]; r.shuffle(chap)
    out = [f"\n### Set {code} — Mixed Test: {title} (30 questions)", "Chapters in this test (types to draw from):"]
    out += [f"- **{c} {NAME[c]}**: {TYPES[c]}" for c in chs]
    out += ["", "| q | chapter | level | answer |", "|---|---|---|---|"] + [f"| {i+1} | {chap[i]} | {lv[i]} | {ans[i]} |" for i in range(30)]
    return out
def write(fname, title, blocks, nq):
    body = HEAD.replace('{TITLE}', title).replace('{NQ}', str(nq)).replace('{FILE}', fname.replace('.md', '_out.md'))
    open(os.path.join(OUT, fname), 'w', encoding='utf-8').write(body + '\n## The sets\n' + '\n'.join(sum(blocks, [])) + '\n')
CH = [c for c, *_ in M if c not in ('M12', 'M13', 'M14', 'M15')] + [TSD] + [c for c, *_ in R]
files = []
HG = [CH[k:k + 8] for k in range(0, len(CH), 8)]
if len(HG[-1]) < 4: last = HG.pop(); HG[-1] = HG[-1] + last
for k, grp in enumerate(HG):
    fn = f'R74_H{k + 1}.md'
    write(fn, 'Chapter HARD-LEVEL sets: ' + ', '.join(NAME[c] for c in grp), [chapter_block(c) for c in grp], 25 * len(grp)); files.append((fn, grp))
for k in range(0, len(MIX), 7):
    grp = MIX[k:k + 7]; fn = f'R74_X{k // 7 + 1}.md'
    write(fn, 'Mixed chapter tests: ' + '; '.join(t for c, t, _ in grp), [mix_block(*g) for g in grp], 30 * len(grp)); files.append((fn, [g[0] for g in grp]))
for f in files: print(f)
