#!/usr/bin/env python3
"""
Fix bogus computer-science / financial-rules-and-accounts / service-rules /
mizoram-administration-and-law / commerce / public-health misclassifications
on Direct MPSC General Studies / GK papers (CAO + all polluted Direct Gazetted
& General Studies papers bank-wide).

Never touches LDE/Departmental papers, Computer Operator/Programmer/Engineering/ITI
technical papers, or UDC/LDC clerical computer-knowledge papers.
"""
import argparse
import re
import psycopg

# Case-sensitive acronyms so "Raja Ram Mohan Roy" and "distinguish man from animals" NEVER match!
GENUINE_CS_ACRONYM_RE = re.compile(
    r"\b(CPU|RAM|ROM|EPROM|EEPROM|BIOS|ALU|TCP/IP|HTTP|HTTPS|FTP|SMTP|DNS|URL|HTML|CSS|SQL|RDBMS|LAN|WAN|USB|SSD|ASCII)\b"
)
GENUINE_CS_PHRASE_RE = re.compile(
    r"\b("
    r"cache memory|microprocessor|motherboard|operating system|"
    r"ms[\s-]?word|ms[\s-]?excel|powerpoint|spreadsheet|word processor|"
    r"ctrl\s*\+|alt\s*\+|shortcut key|keyboard shortcut|"
    r"ip address|mac address|metropolitan area network|local area network|wide area network|"
    r"router|firewall|modem|javascript|python|c\+\+|database|compiler|interpreter|assembler|"
    r"binary number|hexadecimal|octal|kilobyte|megabyte|gigabyte|terabyte|byte\b|unicode|"
    r"malware|trojan|ransomware|phishing|antivirus|encryption|decryption|cryptography|"
    r"cloud computing|blockchain|artificial intelligence|machine learning|supercomputer|"
    r"hard disk|peripheral|input device|output device|dot matrix|inkjet|laser printer|scanner|plotter|"
    r"web browser|search engine|e-?mail|web\s?page|website|client-server|algorithm|flowchart|"
    r"logic gate|flip-?flop|boolean algebra|computer software|computer hardware|firmware|internet connection|connect to the internet"
    r")\b",
    re.I,
)

GENUINE_GOVT_RULES_RE = re.compile(
    r"\b("
    r"fr\s*&\s*sr|fundamental rules|supplementary rules|gfr|general financial rules|"
    r"ccs\s*\(|central civil services|pension rules|conduct rules|leave rules|"
    r"earned leave|half pay leave|commuted leave|maternity leave|joining time|"
    r"cpwd|measurement book|muster roll|imprest|cash book|treasury rules|"
    r"drawing and disbursing|ddo|contingent bill|ta bill|ltc|gpf|"
    r"departmental proceedings|disciplinary authority|minor penalty|major penalty|"
    r"manual of office|office procedure|file register|dak register"
    r")\b",
    re.I,
)

MIZO_RE = re.compile(
    r"\b("
    r"mizo|mizoram|aizawl|lunglei|champhai|serchhip|kolasib|mamit|lawngtlai|siaha|saiha|"
    r"khawzawl|hnahthial|saitual|lushai|lusei|pawih|lai|mara|hmar|paite|bru|chakma|"
    r"chapchar|mim kut|pawl kut|zawlbuk|bawi|kuli|boichhiah|fathang|sachhiah|pasaltha|"
    r"khawthlangtuipui|tlawng|tuirial|chhimtuipui|tuichang|phawngpui|blue mountain|murlen|"
    r"lengteng|dampa|palak|tam dil|rih dil|vantawng|reiek|thlang|khuandim|zofate|chhinlung|"
    r"umfo|mizo union|mnf|laldenga|chawngchilhi|liandova|maurungi|"
    r"cheraw|khuallam|chheihlam|solakia|sarlamkai|tlanglam|hlado|bawhhla|"
    r"mizofed|mizo poetry|mizo literature|mizo society|mizo history|young mizo|yma|mhip|mup"
    r")\b",
    re.I,
)

REASONING_SERIES_RE = re.compile(
    r"(look at this series|next number in the series|missing number|wrong number in the series|"
    r"complete the series|number series|\b\d+,\s*\d+,\s*\d+,\s*\d+)",
    re.I,
)
REASONING_NONVERBAL_RE = re.compile(
    r"(number of triangles|mirror image|water image|paper folding|embedded figure|"
    r"venn diagram|given figure|figure matrix|count the squares)",
    re.I,
)
REASONING_VERBAL_RE = re.compile(
    r"(pick the odd one out|odd one out|find the odd|coded as|blood relation|"
    r"how is .* related to|walks\s+\d+\s*(?:m|km)|facing (?:north|south|east|west)|"
    r"syllogism|all\s+\w+\s+are\s+\w+|seating arrangement|sitting in a row|"
    r"rank from the (?:top|bottom|left|right)|angle between the hands)",
    re.I,
)
MATH_ALGEBRA_RE = re.compile(
    r"(sum of the squares|two-digit number|interchanging the digits|quadratic equation|polynomial|"
    r"value of x\b|linear equation|roots of the equation)",
    re.I,
)
MATH_GEOM_RE = re.compile(
    r"(area of|perimeter of|circumference|radius of|diameter of|volume of|cylinder|cone|sphere|"
    r"right-angled triangle|equilateral triangle|isosceles triangle|trapezium|parallelogram|hypotenuse|pythagoras)",
    re.I,
)
MATH_ARITH_RE = re.compile(
    r"(simple interest|compound interest|cost price|selling price|profit per ?cent|loss per ?cent|"
    r"ratio of .* is \d|average of \d|speed of the train|boat .* stream|pipes? .* cistern|"
    r"days to complete|work together|h\.?c\.?f|l\.?c\.?m|divisible by \d|remainder when)",
    re.I,
)

SCIENCE_BIO_RE = re.compile(
    r"\b("
    r"cell|dna|rna|gene|chromosome|enzyme|hormone|vitamin|protein|carbohydrate|insulin|"
    r"blood|haemoglobin|hemoglobin|heart|kidney|liver|lung|brain|nervous system|neuron|"
    r"photosynthesis|chlorophyll|xylem|phloem|bacteria|virus|fungus|protozoa|malaria|dengue|"
    r"tuberculosis|vaccine|immunity|antibiotic|icmr|medical research|disease|deficiency|"
    r"botany|zoology|mammal|reptile|amphibian|photosynthetic|respiration|digestion|mitosis|meiosis"
    r")\b",
    re.I,
)
SCIENCE_CHEM_RE = re.compile(
    r"\b("
    r"atom|molecule|periodic table|isotope|acid|base|ph value|oxide|"
    r"hydrogen|oxygen|nitrogen|carbon|sodium|potassium|calcium|iron|copper|mercury|"
    r"uranium|plutonium|thorium|alloy|brass|bronze|steel|polymer|catalyst|oxidation|"
    r"reduction|chemical formula|valency|hydrocarbon|methane|ethanol|ammonia|chlorine|ozone"
    r")\b",
    re.I,
)
SCIENCE_PHYS_RE = re.compile(
    r"\b("
    r"newton|velocity|acceleration|momentum|gravity|gravitation|friction|pascal|"
    r"joule|watt|ohm|volt|ampere|resistance|magnet|magnetic|electromagnetic|"
    r"refraction|lens|prism|spectrum|decibel|frequency|wavelength|"
    r"nuclear|radiation|fission|fusion|reactor|isro|satellite|orbit|rocket|chandrayaan|aditya|"
    r"gaganyaan|missile|drdo|radar|sonar|laser|fiber optic|semiconductor|superconductor|"
    r"thermodynamics|barometer|hygrometer|anemometer|seismograph|moisture in the atmosphere|"
    r"instrument is used to measure|si unit"
    r")\b",
    re.I,
)

ENV_RE = re.compile(
    r"\b("
    r"environment|biodiversity|ecosystem|ecology|climate change|global warming|greenhouse|"
    r"kyoto|paris agreement|cop\d+|ramsar|wetland|national park|wildlife sanctuary|biosphere|"
    r"tiger reserve|project tiger|iucn|red data|endangered|deforestation|afforestation|"
    r"pollution|air quality|aqi|acid rain|eutrophication|ozone layer|montreal protocol|"
    r"sustainable development|renewable energy|solar mission|carbon credit|net zero"
    r")\b",
    re.I,
)

CURRENT_AFFAIRS_RE = re.compile(
    r"\b("
    r"2022|2023|2024|2025|2026|2027|olympics|wimbledon|world cup|asian games|commonwealth games|"
    r"nobel prize|abel prize|booker prize|bharat ratna|padma|oscar|grammy|pulitzer|"
    r"g20|g7|brics|asean|quad|bimstec|act east|summit|manthan baithak|ins vikrant|"
    r"aircraft carrier|salman rushdie|adani|celebrated diwali|chaired a|"
    r"recently|launched in|inaugurated|won by|hosted by|ranked \d|"
    r"operation\s+[a-z]+|joint[- ]military"
    r")\b",
    re.I,
)

HISTORY_RE = re.compile(
    r"\b("
    r"harappa|indus valley|vedic|maurya|ashoka|gupta|chola|pallava|chalukya|mughal|akbar|"
    r"aurangzeb|babur|shah jahan|delhi sultanate|maratha|shivaji|vijayanagara|bhakti|sufi|"
    r"east india company|british|viceroy|governor-?general|cornwallis|wellesley|dalhousie|"
    r"bentinck|curzon|mountbatten|permanent settlement|ryotwari|mahalwari|subsidiary alliance|"
    r"doctrine of lapse|regulating act|charter act|pitt's india|revolt of 1857|1857|sepoy|"
    r"indian national congress|gandhi|satyagraha|non-cooperation|civil disobedience|"
    r"quit india|dandi|champaran|kheda|khilafat|swadeshi|partition of bengal|jallianwala|"
    r"simon commission|round table|poona pact|cripps|cabinet mission|subhas|bhagat singh|"
    r"tilak|gokhale|lala lajpat|nehru|patel|raja ram mohan|brahmo samaj|arya samaj|"
    r"dayananda|vivekananda|ramakrishna mission|ishwar chandra|vidyasagar|widow remarriage|"
    r"jyotiba phule|satyashodhak|sati|anandmath|bankim|tagore|fort william|munda|ulgulan|"
    r"birsa|santhal|indigo|vasco da gama|cape of good hope|1498|precepts of jesus|"
    r"socio-religious|reformer|nationalism|capitalist class|intelligentsia|calcutta university|"
    r"women graduates|dismissed from the indian civil service|father of indian renaissance|"
    r"18th century|19th century|20th century"
    r")\b",
    re.I,
)

POLITY_RE = re.compile(
    r"\b("
    r"constitution|article \d+|part[- ]?[ivx]+|schedule|amendment|fundamental right|"
    r"fundamental dut|directive principle|dpsp|preamble|parliament|lok sabha|rajya sabha|"
    r"president of india|vice-?president|governor|chief minister|council of ministers|"
    r"supreme court|high court|judiciary|writ|habeas corpus|mandamus|certiorari|quo warranto|"
    r"election commission|comptroller and auditor|cag|upsc|finance commission|niti aayog|"
    r"panchayati raj|municipality|73rd|74th|sixth schedule|autonomous district|legislative assembly|"
    r"legislative council|speaker|money bill|ordinance|emergency|impeachment|citizenship|"
    r"federalism|attorney general|advocate general|lokpal|nhrc|"
    r"heart and soul of the constitution|constituent assembly"
    r")\b",
    re.I,
)

ECONOMY_RE = re.compile(
    r"\b("
    r"gdp|gnp|nnp|national income|inflation|deflation|stagflation|recession|fiscal|monetary|"
    r"repo rate|reverse repo|bank rate|crr|slr|rbi|reserve bank|sebi|nabard|imf|world bank|wto|"
    r"budget|deficit financing|fiscal deficit|revenue deficit|primary deficit|gst|direct tax|"
    r"indirect tax|minimum support price|msp|subsidy|five year plan|planning commission|"
    r"poverty|unemployment|casualisation|workforce|structural transformation|disinvestment|"
    r"privatisation|liberalisation|fdi|balance of payments|current account|"
    r"capital account|debt instrument|treasury bill|commercial paper|money market|capital market|"
    r"stock exchange|sensex|nifty|microfinance|mgnrega|pm-?kisan|jan dhan|mudra|"
    r"human development index|hdi|gini|lorenz|phillips curve|green revolution|white revolution|"
    r"crop rotation|rural.*landless"
    r")\b",
    re.I,
)

GEOGRAPHY_RE = re.compile(
    r"\b("
    r"river|tributary|delta|estuary|dam|reservoir|lake|glacier|waterfall|ocean|strait|"
    r"channel|gulf|bay|peninsula|island|archipelago|andaman|nicobar|lakshadweep|mountain|"
    r"himalaya|ghats|nilgiri|anaimalai|satpura|vindhya|aravalli|deccan|plateau|desert|thar|"
    r"valley|fault|tectonic|earthquake|volcano|igneous|sedimentary|metamorphic|"
    r"alluvial|black soil|laterite|regur|monsoon|cyclone|el nino|la nina|latitude|longitude|"
    r"tropic of cancer|equator|sunshine directly overhead|standard time|census|"
    r"million-plus cities|population density|literacy rate|sex ratio|harbor|harbour|port|"
    r"bauxite|mica|petroleum|kharif|rabi|zaid|savannah|tundra|taiga|rainforest|mangrove"
    r")\b",
    re.I,
)

TARGETS = {
    "indian-history": ("general-studies", "General Studies", "general-studies/indian-history", "Indian History"),
    "current-affairs": ("general-studies", "General Studies", "general-studies/current-affairs", "Current Affairs"),
    "indian-polity": ("general-studies", "General Studies", "general-studies/indian-polity", "Indian Polity"),
    "indian-economy": ("general-studies", "General Studies", "general-studies/indian-economy", "Indian Economy"),
    "geography": ("general-studies", "General Studies", "general-studies/geography", "Geography"),
    "environment": ("general-studies", "General Studies", "general-studies/environment", "Environment"),
    "static-gk": ("general-knowledge", "General Knowledge", "general-knowledge/static-gk", "Static GK"),
    "sci-news": ("general-knowledge", "General Knowledge", "general-knowledge/science-in-the-news", "Science in the news"),
    "mizo-culture": ("mizo", "Mizo", "mizo/society-and-culture", "Mizo Society, Culture & Heritage"),
    "mizo-lit": ("mizo", "Mizo", "mizo/literature", "Literature"),
    "bio": ("science", "Science", "science/biology", "Biology"),
    "chem": ("science", "Science", "science/chemistry", "Chemistry"),
    "phys": ("science", "Science", "science/physics", "Physics"),
    "verbal": ("reasoning-and-aptitude", "Reasoning and Aptitude", "reasoning-and-aptitude/verbal-reasoning", "Verbal Reasoning"),
    "nonverbal": ("reasoning-and-aptitude", "Reasoning and Aptitude", "reasoning-and-aptitude/non-verbal-reasoning", "Non-verbal Reasoning"),
    "series": ("reasoning-and-aptitude", "Reasoning and Aptitude", "reasoning-and-aptitude/series", "Series"),
    "arith": ("mathematics", "Mathematics", "mathematics/arithmetic", "Arithmetic"),
    "algebra": ("mathematics", "Mathematics", "mathematics/algebra", "Algebra"),
    "geom": ("mathematics", "Mathematics", "mathematics/geometry", "Geometry"),
}


def paper_slot(paper_id: str, exam_name: str) -> str:
    s = f"{paper_id} {exam_name or ''}"
    if re.search(r"studies[\s\-_]*(?:paper[\s\-_]*)?iii\b|paper[\s\-_]*iii\b", s, re.I):
        return "GS-III"
    if re.search(r"studies[\s\-_]*(?:paper[\s\-_]*)?ii\b|paper[\s\-_]*ii\b", s, re.I):
        return "GS-II"
    if re.search(r"studies[\s\-_]*(?:paper[\s\-_]*)?i\b|paper[\s\-_]*i\b", s, re.I):
        return "GS-I"
    return "GS"


def is_genuine_cs(text: str) -> bool:
    return bool(GENUINE_CS_ACRONYM_RE.search(text) or GENUINE_CS_PHRASE_RE.search(text))


def classify_gs_question(question: str, options_text: str, slot: str, cur_subject: str, col_id: str):
    full = f"{question} {options_text}".strip()

    # In CAO (no Computer Science syllabus), any genuine IT/Tech question belongs in Science in the News
    if cur_subject == "computer-science" and is_genuine_cs(full):
        if col_id == "cooperative-audit-officer":
            return TARGETS["sci-news"]
        return None
    if cur_subject in ("financial-rules-and-accounts", "service-rules-and-office-procedure") and GENUINE_GOVT_RULES_RE.search(full):
        return None

    # 1. Mizoram / Mizo
    if MIZO_RE.search(full):
        if re.search(r"\b(poetry|poem|author|wrote|novel|literature|hlado|bawhhla|thlang|khuandim|meaning of|means)\b", full, re.I):
            return TARGETS["mizo-lit"]
        return TARGETS["mizo-culture"]

    # 2. Reasoning & Math (check question stem only to avoid option noise!)
    if REASONING_SERIES_RE.search(question):
        return TARGETS["series"]
    if REASONING_NONVERBAL_RE.search(question):
        return TARGETS["nonverbal"]
    if REASONING_VERBAL_RE.search(question):
        return TARGETS["verbal"]
    if MATH_ALGEBRA_RE.search(question):
        return TARGETS["algebra"]
    if MATH_GEOM_RE.search(question) and re.search(r"\d", question):
        return TARGETS["geom"]
    if MATH_ARITH_RE.search(question) and re.search(r"\d", question):
        return TARGETS["arith"]

    # 3. Environment & Science
    if ENV_RE.search(full):
        return TARGETS["environment"]
    if SCIENCE_BIO_RE.search(full):
        return TARGETS["bio"]
    if SCIENCE_CHEM_RE.search(full):
        return TARGETS["chem"]
    if SCIENCE_PHYS_RE.search(full):
        return TARGETS["phys"]

    # 4. Core GS pillars (History & Current Affairs before Polity/Economy/Geography)
    if HISTORY_RE.search(full):
        return TARGETS["indian-history"]
    if CURRENT_AFFAIRS_RE.search(full):
        return TARGETS["current-affairs"]
    if POLITY_RE.search(full):
        return TARGETS["indian-polity"]
    if ECONOMY_RE.search(full):
        return TARGETS["indian-economy"]
    if GEOGRAPHY_RE.search(full):
        return TARGETS["geography"]

    # 5. Slot-aware safe fallback (matches official MPSC Gazetted GS I / II / III split)
    if slot == "GS-I":
        return TARGETS["current-affairs"]
    if slot == "GS-II":
        return TARGETS["indian-polity"]
    if slot == "GS-III":
        return TARGETS["phys"]
    return TARGETS["static-gk"]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()

    conn = psycopg.connect("dbname=mpsc user=postgres")
    cur = conn.cursor()

    cur.execute("""
        SELECT DISTINCT ON (a.canonical_id)
               a.canonical_id, c.id AS col_id, p.id AS paper_id, p.exam_name,
               qc.subject_id, qc.topic_id, a.question, coalesce(a.options::text, '')
        FROM collections c
        JOIN collection_papers cp ON cp.collection_id = c.id AND cp.version = c.live_version AND cp.allow_browse = TRUE
        JOIN papers p ON p.id = cp.paper_id
        JOIN appearances a ON a.paper_id = p.id
        JOIN question_classifications qc ON qc.question_id = a.canonical_id AND qc.review_status = 'approved'
        WHERE c.visibility = 'public' AND c.kind = 'exam'
          AND p.exam_type IN ('Direct', 'Direct_NG')
          AND (p.id ~* 'general studies|general knowledge|\\bgs\\b|\\bgk\\b'
               OR p.exam_name ~* 'general studies|general knowledge')
          AND c.id NOT IN (
            'udc', 'ldc', 'assistant', 'assistant-udc-combined',
            'combined-non-gazetted', 'group-b-non-gazetted',
            'computer-operator', 'programmer-under-phe-deptt-2018',
            'iti-instructor-2026', 'mes', 'junior-engineer'
          )
          AND (
            qc.subject_id IN ('computer-science', 'financial-rules-and-accounts', 'service-rules-and-office-procedure')
            OR (c.id = 'cooperative-audit-officer' AND qc.subject_id IN ('mizoram-administration-and-law', 'commerce', 'public-health'))
          )
        ORDER BY a.canonical_id, (c.id = 'cooperative-audit-officer') DESC, p.year DESC NULLS LAST
    """)
    rows = cur.fetchall()
    print(f"Scanned {len(rows)} candidate misclassified questions.")

    updates = []
    kept = []
    counts_by_target = {}
    for qid, col_id, pid, ename, cur_subj, cur_topic, qtext, opts in rows:
        slot = paper_slot(pid, ename)
        res = classify_gs_question(qtext or "", opts or "", slot, cur_subj, col_id)
        if res is None:
            kept.append((col_id, cur_subj, (qtext or "")[:90]))
            continue
        subj_id, subj_lbl, topic_id, topic_lbl = res
        updates.append((subj_id, subj_lbl, topic_id, topic_lbl, qid, col_id, cur_subj, (qtext or "")[:90]))
        counts_by_target[topic_id] = counts_by_target.get(topic_id, 0) + 1

    print(f"Will reclassify: {len(updates)} | Kept genuine CS/Rules: {len(kept)}")
    print("Target distribution:", sorted(counts_by_target.items(), key=lambda x: -x[1]))
    print("\nAll kept genuine (first 15):")
    for k in kept[:15]:
        print("  KEPT:", k)
    cao_u = [u for u in updates if u[5] == "cooperative-audit-officer"]
    print(f"\nCAO updates: {len(cao_u)} / {sum(1 for r in rows if r[1]=='cooperative-audit-officer')}")
    for u in cao_u[:20]:
        print(f"  {u[6]} -> {u[2]} | {u[7]}")

    if args.apply:
        for subj_id, subj_lbl, topic_id, topic_lbl, qid, *_ in updates:
            cur.execute("""
                UPDATE question_classifications
                   SET subject_id = %s,
                       subject_label = %s,
                       topic_id = %s,
                       topic_label = %s,
                       subtopic_id = NULL,
                       subtopic_label = NULL,
                       source = 'manual',
                       updated_at = now()
                 WHERE question_id = %s AND review_status = 'approved'
            """, (subj_id, subj_lbl, topic_id, topic_lbl, qid))
        cur.execute("""
            UPDATE question_classifications qc
               SET topic_id = 'mizo/society-and-culture',
                   topic_label = 'Mizo Society, Culture & Heritage',
                   updated_at = now()
             WHERE qc.review_status = 'approved'
               AND qc.subject_id = 'mizo'
               AND qc.topic_id IS NULL
               AND EXISTS (
                 SELECT 1 FROM collection_papers cp
                 JOIN collections c ON c.id = cp.collection_id AND c.live_version = cp.version
                 JOIN appearances a ON a.paper_id = cp.paper_id
                 WHERE cp.collection_id = 'cooperative-audit-officer'
                   AND cp.allow_browse = TRUE
                   AND a.canonical_id = qc.question_id
               )
        """)
        print(f"Backfilled untopic'd CAO Mizo rows: {cur.rowcount}")
        conn.commit()
        print("COMMITTED ALL RECLASSIFICATIONS.")


if __name__ == "__main__":
    main()
