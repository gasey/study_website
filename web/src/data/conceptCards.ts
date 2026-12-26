/**
 * Shared concept-level learning cards keyed by canonical review_taxonomy
 * subtopic_id (and topic_id fallback). Works automatically across ALL exams
 * (MCS Prelims, UDC, LDC, Group B, SSC, UPSC, etc.) — any exam with Arithmetic,
 * Reasoning, or English questions inherits these cards automatically.
 *
 * Distilled from the india-study-map interactive labs (lab-maths, lab-paper2,
 * tenses-and-voice, and mpsc-english-mcq-masterclass).
 */

export interface ConceptCardData {
  id: string
  title: string
  category: 'Arithmetic' | 'Reasoning' | 'English Grammar' | 'English Vocabulary'
  intuition: string
  rules: string[]
  workedExample: {
    question: string
    steps: string[]
    answer: string
  }
  examTrap: string
  guideHref: string
  guideLabel: string
}

export const CONCEPT_CARDS: Record<string, ConceptCardData> = {
  // ── ARITHMETIC (15 subtopics) ─────────────────────────────────────────────
  'mathematics/arithmetic/number-system': {
    id: 'mathematics/arithmetic/number-system',
    title: 'Number System, Surds & Roots',
    category: 'Arithmetic',
    intuition: 'Most number-system MCQs crack in 10 seconds using divisibility tests, unit-digit cycles (repeat every 4 powers), or squaring away surds.',
    rules: [
      'Divisible by 3 or 9 ⇔ sum of digits is divisible by 3 or 9',
      'Divisible by 11 ⇔ (sum of odd-place digits − even-place digits) is 0 or 11k',
      'Unit digit of aⁿ repeats every 4 powers (use n mod 4; if 0 use 4)',
      '1 is neither prime nor composite; 2 is the only even prime',
    ],
    workedExample: {
      question: 'Find the unit digit of 7²⁵.',
      steps: [
        'Cycle of 7: 7¹ = 7, 7² = 9, 7³ = 3, 7⁴ = 1 (period 4).',
        'Divide power by 4: 25 = 4 × 6 + 1 → remainder 1.',
        'Take the 1st digit in the cycle → 7.',
      ],
      answer: '7',
    },
    examTrap: 'Never treat 1 as a prime number, and when power ÷ 4 gives remainder 0, use the 4th power — not the 0th.',
    guideHref: '/guides/maths-and-arithmetic',
    guideLabel: 'Full Arithmetic Handbook →',
  },
  'mathematics/arithmetic/hcf-and-lcm': {
    id: 'mathematics/arithmetic/hcf-and-lcm',
    title: 'HCF & LCM',
    category: 'Arithmetic',
    intuition: 'HCF is the largest tile that divides both numbers cleanly; LCM is the first time two repeating bells ring together again.',
    rules: [
      'HCF × LCM = Product of the two numbers (valid for 2 numbers only)',
      'HCF of fractions = HCF(numerators) / LCM(denominators)',
      'LCM of fractions = LCM(numerators) / HCF(denominators)',
      'Same remainder r when dividing → LCM(a, b, c) + r',
    ],
    workedExample: {
      question: 'Two numbers have HCF 12 and LCM 144. If one number is 36, find the other.',
      steps: [
        'Use HCF × LCM = First × Second.',
        '12 × 144 = 36 × x → x = (12 × 144) / 36 = 144 / 3 = 48.',
      ],
      answer: '48',
    },
    examTrap: 'HCF × LCM = a × b works ONLY for two numbers — never apply it blindly to three numbers.',
    guideHref: '/guides/maths-and-arithmetic',
    guideLabel: 'Full Arithmetic Handbook →',
  },
  'mathematics/arithmetic/simplification': {
    id: 'mathematics/arithmetic/simplification',
    title: 'Simplification (BODMAS)',
    category: 'Arithmetic',
    intuition: 'Treat every long expression like an onion: strip Brackets and "Of" first, then Division/Multiplication left-to-right, and Addition/Subtraction last.',
    rules: [
      'Order: V (Vinculum/bar) → B (Brackets) → O (Of / Powers) → D/M (left to right) → A/S',
      'a² − b² = (a − b)(a + b) often cancels giant denominators in one line',
      'Mixed fractions: add whole numbers and fractional parts separately',
    ],
    workedExample: {
      question: 'Find the value of 36⅕ + 36⅖ + 36⅗ + 36⅘.',
      steps: [
        'Whole parts: 36 × 4 = 144.',
        'Fractions: (1 + 2 + 3 + 4) / 5 = 10 / 5 = 2.',
        'Total = 144 + 2 = 146.',
      ],
      answer: '146',
    },
    examTrap: 'Remember "of" binds tighter than ÷: 12 ÷ 3 of 2 = 12 ÷ 6 = 2, NOT (12 ÷ 3) × 2 = 8.',
    guideHref: '/guides/maths-and-arithmetic',
    guideLabel: 'Full Arithmetic Handbook →',
  },
  'mathematics/arithmetic/percentages': {
    id: 'mathematics/arithmetic/percentages',
    title: 'Percentages',
    category: 'Arithmetic',
    intuition: 'Convert common percentages to fractions (25% = ¼, 20% = ⅕, 12.5% = ⅛) so multiplication turns into simple division.',
    rules: [
      '% change = (Change / Original) × 100 — always divide by the ORIGINAL value',
      'Successive changes of a% and b%: net % = a + b + (ab / 100)',
      'If A is x% more than B, B is [x / (100 + x)] × 100% less than A',
    ],
    workedExample: {
      question: 'A price increases by 20% and then decreases by 20%. Find the net percentage change.',
      steps: [
        'Apply a + b + ab/100 with a = +20, b = −20.',
        '20 − 20 + (20 × −20) / 100 = −4%.',
      ],
      answer: '4% decrease',
    },
    examTrap: '+20% followed by −20% NEVER returns to 0% — it always drops by (x² / 100)%.',
    guideHref: '/guides/maths-and-arithmetic',
    guideLabel: 'Full Arithmetic Handbook →',
  },
  'mathematics/arithmetic/ratio-and-proportion': {
    id: 'mathematics/arithmetic/ratio-and-proportion',
    title: 'Ratio & Proportion',
    category: 'Arithmetic',
    intuition: 'A ratio is just equal-sized shares — find the value of 1 share (Total ÷ sum of parts) and every answer falls out immediately.',
    rules: [
      'Share of A in ratio a : b = [a / (a + b)] × Total',
      'If a : b = c : d, then ad = bc (product of extremes = product of means)',
      'Mean proportional of a and b = √(ab); third proportional = b² / a',
    ],
    workedExample: {
      question: 'Divide ₹840 between A and B in the ratio 3 : 4.',
      steps: [
        'Total parts = 3 + 4 = 7 parts.',
        '1 part = 840 ÷ 7 = ₹120.',
        'A = 3 × 120 = ₹360; B = 4 × 120 = ₹480.',
      ],
      answer: '₹360 and ₹480',
    },
    examTrap: 'When combining A:B and B:C, always make the common term B equal first before reading A:B:C.',
    guideHref: '/guides/maths-and-arithmetic',
    guideLabel: 'Full Arithmetic Handbook →',
  },
  'mathematics/arithmetic/averages': {
    id: 'mathematics/arithmetic/averages',
    title: 'Averages',
    category: 'Arithmetic',
    intuition: 'Think of average as levelling everyone to the same height: if a newcomer raises the average of N people by d, they brought enough extra to lift all N people by d.',
    rules: [
      'Sum = Average × Count',
      'Newcomer value = Old Average + (New Count × Change in Average)',
      'Average of consecutive numbers (or any AP) = (First + Last) / 2',
    ],
    workedExample: {
      question: 'Average weight of 24 students is 35 kg. Including the teacher raises it to 36 kg. Find the teacher’s weight.',
      steps: [
        'New count = 25; average rises by +1 kg for all 25 people.',
        'Teacher’s weight = 35 + (25 × 1) = 60 kg.',
      ],
      answer: '60 kg',
    },
    examTrap: 'Never average two speeds directly — average speed for equal distances is 2xy / (x + y), not (x + y)/2.',
    guideHref: '/guides/maths-and-arithmetic',
    guideLabel: 'Full Arithmetic Handbook →',
  },
  'mathematics/arithmetic/profit-and-loss': {
    id: 'mathematics/arithmetic/profit-and-loss',
    title: 'Profit & Loss',
    category: 'Arithmetic',
    intuition: 'Cost Price (CP) is always 100% unless stated otherwise — Selling Price is simply CP × (100 ± %) / 100.',
    rules: [
      'Profit % = (Profit / CP) × 100 · Loss % = (Loss / CP) × 100',
      'SP = CP × (100 + P%) / 100 · CP = SP × 100 / (100 + P%)',
      'Two items sold at same SP, one at +x% and one at −x% → always Loss of (x² / 100)%',
    ],
    workedExample: {
      question: 'An article sold for ₹540 gives a 20% profit. Find its Cost Price.',
      steps: [
        'SP represents 120% of CP.',
        'CP = 540 × (100 / 120) = ₹450.',
      ],
      answer: '₹450',
    },
    examTrap: 'Never compute profit% on Selling Price (SP) unless the question explicitly says "profit on selling price".',
    guideHref: '/guides/maths-and-arithmetic',
    guideLabel: 'Full Arithmetic Handbook →',
  },
  'mathematics/arithmetic/discount': {
    id: 'mathematics/arithmetic/discount',
    title: 'Discount & Marked Price',
    category: 'Arithmetic',
    intuition: 'Discount is ALWAYS calculated on Marked Price (MP), while Profit/Loss is ALWAYS calculated on Cost Price (CP) — they meet at Selling Price (SP).',
    rules: [
      'SP = MP × (100 − D%) / 100',
      'Direct bridge: CP / MP = (100 − D%) / (100 + P%)',
      'Two successive discounts d₁% and d₂% = single discount of d₁ + d₂ − (d₁d₂ / 100)%',
    ],
    workedExample: {
      question: 'Find the single equivalent discount for successive discounts of 20% and 10%.',
      steps: [
        'Net discount = 20 + 10 − (20 × 10) / 100 = 30 − 2 = 28%.',
      ],
      answer: '28%',
    },
    examTrap: 'Successive discounts of 20% and 10% equal 28%, NOT 30% — the second discount applies to the reduced price.',
    guideHref: '/guides/maths-and-arithmetic',
    guideLabel: 'Full Arithmetic Handbook →',
  },
  'mathematics/arithmetic/simple-and-compound-interest': {
    id: 'mathematics/arithmetic/simple-and-compound-interest',
    title: 'Simple & Compound Interest',
    category: 'Arithmetic',
    intuition: 'Simple Interest adds the same flat rupee amount every year; Compound Interest charges interest on previous interest too.',
    rules: [
      'SI = (P × R × T) / 100 · Amount = P + SI',
      'CI Amount = P × (1 + R/100)ᵀ · CI = Amount − P',
      'Half-yearly compounding: halve the rate (R/2) and double the time (2T)',
      '2-year CI − SI difference = P × (R / 100)²',
    ],
    workedExample: {
      question: 'Find the difference between CI and SI on ₹5,000 at 10% p.a. for 2 years.',
      steps: [
        'Use 2-year shortcut: Difference = P × (R / 100)².',
        '5000 × (10 / 100)² = 5000 × 0.01 = ₹50.',
      ],
      answer: '₹50',
    },
    examTrap: 'Check whether the question asks for Interest (CI/SI) or total Amount (P + Interest), and watch for "compounded half-yearly"!',
    guideHref: '/guides/maths-and-arithmetic',
    guideLabel: 'Full Arithmetic Handbook →',
  },
  'mathematics/arithmetic/time-and-work': {
    id: 'mathematics/arithmetic/time-and-work',
    title: 'Time, Work & Pipes',
    category: 'Arithmetic',
    intuition: 'Avoid messy fractions — set Total Work = LCM of the given days, find each person’s daily units, and add/subtract rates.',
    rules: [
      'LCM Method: Total Work = LCM(days); Efficiency = Total Work ÷ Days',
      'Together time for A (x days) and B (y days) = (x × y) / (x + y)',
      'Chain rule: M₁ × D₁ × H₁ / W₁ = M₂ × D₂ × H₂ / W₂',
      'Outlet pipe has negative rate (−units/hr)',
    ],
    workedExample: {
      question: 'A finishes a job in 10 days and B in 15 days. How many days will they take together?',
      steps: [
        'Take Total Work = LCM(10, 15) = 30 units.',
        'A does 3 units/day, B does 2 units/day → together 5 units/day.',
        'Days = 30 ÷ 5 = 6 days.',
      ],
      answer: '6 days',
    },
    examTrap: 'More workers means FEWER days (inverse proportion) — never multiply days when workers increase.',
    guideHref: '/guides/maths-and-arithmetic',
    guideLabel: 'Full Arithmetic Handbook →',
  },
  'mathematics/arithmetic/time-speed-distance': {
    id: 'mathematics/arithmetic/time-speed-distance',
    title: 'Time, Speed, Distance & Trains',
    category: 'Arithmetic',
    intuition: 'Match your units FIRST (km/h ↔ m/s via × 5/18 or × 18/5), then add speeds for opposite directions and subtract for same direction.',
    rules: [
      'Distance = Speed × Time · km/h → m/s: multiply by 5/18 · m/s → km/h: multiply by 18/5',
      'Train crossing a pole: distance = Train length; crossing a platform: Train + Platform',
      'Relative speed: opposite directions = S₁ + S₂; same direction = |S₁ − S₂|',
      'Boats: Downstream = B + S; Upstream = B − S',
    ],
    workedExample: {
      question: 'A train at 72 km/h crosses a pole in 15 seconds. Find its length.',
      steps: [
        'Convert speed: 72 × (5 / 18) = 20 m/s.',
        'Length = Speed × Time = 20 × 15 = 300 m.',
      ],
      answer: '300 m',
    },
    examTrap: 'Mixing km/h with seconds is the #1 error — always convert km/h to m/s (× 5/18) before multiplying by seconds.',
    guideHref: '/guides/maths-and-arithmetic',
    guideLabel: 'Full Arithmetic Handbook →',
  },
  'mathematics/arithmetic/ages': {
    id: 'mathematics/arithmetic/ages',
    title: 'Problems on Ages',
    category: 'Arithmetic',
    intuition: 'The age DIFFERENCE between two people never changes across time — use that constant gap to align ratios across past, present, and future.',
    rules: [
      'Let present ages match the ratio (e.g. 3x and 5x)',
      '"t years ago" → subtract t from BOTH; "t years hence" → add t to BOTH',
      'Age difference stays constant forever: (A − B) today = (A − B) 10 years ago',
    ],
    workedExample: {
      question: 'Present ages of A and B are in ratio 3 : 4. After 5 years the ratio becomes 4 : 5. Find A’s present age.',
      steps: [
        'Both ratio terms rise by +1 part (3→4 and 4→5) in 5 years.',
        'So 1 part = 5 years → A’s present age = 3 × 5 = 15 years.',
      ],
      answer: '15 years',
    },
    examTrap: 'Check whether the question asks for PRESENT age or age after/before N years.',
    guideHref: '/guides/maths-and-arithmetic',
    guideLabel: 'Full Arithmetic Handbook →',
  },
  'mathematics/arithmetic/mixtures-and-alligation': {
    id: 'mathematics/arithmetic/mixtures-and-alligation',
    title: 'Mixtures & Alligation',
    category: 'Arithmetic',
    intuition: 'If you add only water, the quantity of milk stays 100% unchanged — lock the unchanged ingredient to solve in two lines.',
    rules: [
      'Alligation cross: Ratio (Cheaper : Dearer) = (Dearer − Mean) : (Mean − Cheaper)',
      'Adding water only → Milk quantity before = Milk quantity after',
      'Repeated replacement (n times): Remaining = Initial × (1 − replaced / total)ⁿ',
    ],
    workedExample: {
      question: 'In 60 L of milk and water (ratio 2 : 1), how much water must be added to make the ratio 1 : 2?',
      steps: [
        'Initially: Milk = 40 L, Water = 20 L.',
        'Milk stays 40 L. For new ratio 1 : 2, Water must be 80 L.',
        'Water to add = 80 − 20 = 60 L.',
      ],
      answer: '60 litres',
    },
    examTrap: 'Always place the MEAN value strictly between Cheaper and Dearer in the alligation cross.',
    guideHref: '/guides/maths-and-arithmetic',
    guideLabel: 'Full Arithmetic Handbook →',
  },
  'mathematics/arithmetic/partnership': {
    id: 'mathematics/arithmetic/partnership',
    title: 'Partnership',
    category: 'Arithmetic',
    intuition: 'Profit is shared strictly in proportion to (Capital × Time) — money invested for twice as many months earns twice the share.',
    rules: [
      'Profit Ratio = (Capital₁ × Time₁) : (Capital₂ × Time₂)',
      'Keep all Time values in the same unit (all months or all years)',
      'Working partner salary is deducted from total profit BEFORE splitting the remainder',
    ],
    workedExample: {
      question: 'A invests ₹4,000 for 12 months and B invests ₹6,000 for 8 months. Find their profit ratio.',
      steps: [
        'A : B = (4000 × 12) : (6000 × 8) = 48,000 : 48,000 = 1 : 1.',
      ],
      answer: '1 : 1 (equal)',
    },
    examTrap: '"B joined after 4 months" in a 1-year business means B’s time is 12 − 4 = 8 months, NOT 4 months.',
    guideHref: '/guides/maths-and-arithmetic',
    guideLabel: 'Full Arithmetic Handbook →',
  },
  'mathematics/arithmetic/sequences-and-progressions': {
    id: 'mathematics/arithmetic/sequences-and-progressions',
    title: 'Sequences & Progressions',
    category: 'Arithmetic',
    intuition: 'In an Arithmetic Progression (AP), every step adds the same jump d; the average of the whole list is just the midpoint of the first and last terms.',
    rules: [
      'AP nth term: aₙ = a + (n − 1)d',
      'AP sum: Sₙ = (n / 2) × (First + Last) = (n / 2) × [2a + (n − 1)d]',
      'Sum of first n natural numbers = n(n + 1) / 2 · first n odd numbers = n²',
    ],
    workedExample: {
      question: 'Find the sum of the first 30 natural numbers.',
      steps: [
        'Use n(n + 1) / 2 with n = 30.',
        '30 × 31 / 2 = 15 × 31 = 465.',
      ],
      answer: '465',
    },
    examTrap: 'Count terms carefully: from a to b inclusive, n = [(b − a) / d] + 1 — don’t forget the +1.',
    guideHref: '/guides/maths-and-arithmetic',
    guideLabel: 'Full Arithmetic Handbook →',
  },
  'mathematics/mensuration/area': {
    id: 'mathematics/mensuration/area',
    title: 'Mensuration — 2D Area & Perimeter',
    category: 'Arithmetic',
    intuition: 'Memorize the 5 core shapes (Rectangle, Square, Triangle, Circle, Trapezium) and notice how scaling every side by k multiplies area by k².',
    rules: [
      'Rectangle: Area = l × b, Perimeter = 2(l + b) · Square: Area = a² = d²/2',
      'Circle: Area = πr², Circumference = 2πr (take π = 22/7 when r is a multiple of 7)',
      'Triangle: Area = ½ × base × height · Equilateral = (√3 / 4)a² · Heron’s = √[s(s−a)(s−b)(s−c)]',
      'If each side increases by x%, Area increases by (2x + x²/100)%',
    ],
    workedExample: {
      question: 'Find the area of a circle of radius 14 cm.',
      steps: [
        'Use Area = πr² with π = 22/7 and r = 14.',
        '(22 / 7) × 14 × 14 = 22 × 2 × 14 = 616 cm².',
      ],
      answer: '616 cm²',
    },
    examTrap: 'Check whether the question gives DIAMETER or RADIUS — divide diameter by 2 before squaring!',
    guideHref: '/guides/maths-and-arithmetic#mensuration-2d-3d',
    guideLabel: 'Mensuration Formulas →',
  },
  'mathematics/mensuration/volume': {
    id: 'mathematics/mensuration/volume',
    title: 'Mensuration — 3D Volume & Surface Area',
    category: 'Arithmetic',
    intuition: 'For uniform prisms (cuboid, cube, cylinder), Volume is always (Base Area × Height); for pointed shapes (cone, pyramid), take ⅓ of the cylinder/prism.',
    rules: [
      'Cuboid: V = lbh, TSA = 2(lb + bh + hl) · Cube: V = a³, TSA = 6a²',
      'Cylinder: V = πr²h, CSA = 2πrh · Cone: V = ⅓πr²h, CSA = πrl (l = √(r²+h²))',
      'Sphere: V = (4/3)πr³, SA = 4πr² · Hemisphere: V = (2/3)πr³, TSA = 3πr²',
      'Recasting / melting one solid into another preserves TOTAL VOLUME',
    ],
    workedExample: {
      question: 'A metal cube of side 6 cm is melted into small cubes of side 2 cm. How many small cubes are formed?',
      steps: [
        'Count = Big Volume ÷ Small Volume = 6³ ÷ 2³ = 216 ÷ 8 = 27.',
      ],
      answer: '27 cubes',
    },
    examTrap: 'Watch Curved Surface Area (CSA) vs Total Surface Area (TSA) — a solid hemisphere’s TSA is 3πr², not 2πr².',
    guideHref: '/guides/maths-and-arithmetic#mensuration-2d-3d',
    guideLabel: 'Mensuration Formulas →',
  },
  'mathematics/algebra/algebraic-expressions': {
    id: 'mathematics/algebra/algebraic-expressions',
    title: 'Algebraic Expressions & Identities',
    category: 'Arithmetic',
    intuition: 'Almost every MPSC algebra MCQ is one of 5 standard identities in disguise — spot (a + b)², (a − b)², a² − b², or (x + 1/x)².',
    rules: [
      '(a + b)² = a² + 2ab + b² · (a − b)² = a² − 2ab + b² · a² − b² = (a − b)(a + b)',
      'a³ + b³ = (a + b)(a² − ab + b²) · a³ − b³ = (a − b)(a² + ab + b²)',
      'If x + 1/x = k, then x² + 1/x² = k² − 2 and x³ + 1/x³ = k³ − 3k',
      'If a + b + c = 0, then a³ + b³ + c³ = 3abc',
    ],
    workedExample: {
      question: 'If x + 1/x = 5, find x² + 1/x².',
      steps: [
        'Use x² + 1/x² = k² − 2 with k = 5.',
        '5² − 2 = 25 − 2 = 23.',
      ],
      answer: '23',
    },
    examTrap: 'For x − 1/x = k, it’s k² + 2 (plus 2!), whereas for x + 1/x = k it’s k² − 2.',
    guideHref: '/guides/maths-and-arithmetic#algebra-probability-pnc',
    guideLabel: 'Algebra & Identities →',
  },
  'mathematics/algebra/linear-equations': {
    id: 'mathematics/algebra/linear-equations',
    title: 'Linear Equations',
    category: 'Arithmetic',
    intuition: 'With two equations in x and y, add or subtract them directly (elimination) — or plug the 4 MCQ options straight back in to verify in 5 seconds.',
    rules: [
      'Isolate the variable by doing the same operation to both sides',
      'Unique solution: a₁/a₂ ≠ b₁/b₂ · No solution (parallel): a₁/a₂ = b₁/b₂ ≠ c₁/c₂',
      'Infinitely many solutions (coincident): a₁/a₂ = b₁/b₂ = c₁/c₂',
    ],
    workedExample: {
      question: 'If x + y = 14 and x − y = 4, find x and y.',
      steps: [
        'Add both equations: 2x = 18 → x = 9.',
        'Substitute: 9 + y = 14 → y = 5.',
      ],
      answer: 'x = 9, y = 5',
    },
    examTrap: 'When moving a negative term across "=", don’t forget to flip its sign, and always double-check which variable (x or y) is asked.',
    guideHref: '/guides/maths-and-arithmetic#algebra-probability-pnc',
    guideLabel: 'Algebra & Identities →',
  },
  'mathematics/algebra/quadratic-equations': {
    id: 'mathematics/algebra/quadratic-equations',
    title: 'Quadratic Equations',
    category: 'Arithmetic',
    intuition: 'For ax² + bx + c = 0, sum and product of roots (−b/a and c/a) solve most MCQs without ever using the quadratic formula.',
    rules: [
      'Sum of roots (α + β) = −b / a · Product of roots (αβ) = c / a',
      'Discriminant D = b² − 4ac: D > 0 (2 real distinct), D = 0 (equal roots), D < 0 (no real roots)',
      'Equation from roots α, β: x² − (α + β)x + αβ = 0',
    ],
    workedExample: {
      question: 'Find the sum and product of roots of 2x² − 7x + 6 = 0.',
      steps: [
        'Here a = 2, b = −7, c = 6.',
        'Sum = −(−7)/2 = 7/2 · Product = 6/2 = 3.',
      ],
      answer: 'Sum = 7/2, Product = 3',
    },
    examTrap: 'Mind the minus sign in Sum of roots = −b/a — when b is negative, −b becomes positive!',
    guideHref: '/guides/maths-and-arithmetic#algebra-probability-pnc',
    guideLabel: 'Algebra & Identities →',
  },
  'mathematics/geometry/triangles': {
    id: 'mathematics/geometry/triangles',
    title: 'Triangles',
    category: 'Arithmetic',
    intuition: 'Three rules solve 90% of triangle questions: interior angles sum to 180°, exterior angle = sum of two opposite interiors, and Pythagoras triples (3-4-5, 5-12-13, 8-15-17).',
    rules: [
      'Sum of interior angles = 180° · Exterior angle = sum of two opposite interior angles',
      'Triangle inequality: sum of any two sides > third side',
      'Similar triangles: Ratio of Areas = (Ratio of corresponding sides)²',
      'Pythagorean triples: (3,4,5), (5,12,13), (7,24,25), (8,15,17)',
    ],
    workedExample: {
      question: 'Two angles of a triangle are 55° and 75°. Find the third angle.',
      steps: [
        'Third angle = 180° − (55° + 75°) = 180° − 130° = 50°.',
      ],
      answer: '50°',
    },
    examTrap: 'For similar triangles with side ratio 2 : 3, the AREA ratio is 4 : 9 (squared!), while the PERIMETER ratio stays 2 : 3.',
    guideHref: '/guides/maths-and-arithmetic#geometry-trig-di-stats',
    guideLabel: 'Geometry Essentials →',
  },
  'mathematics/geometry/circles': {
    id: 'mathematics/geometry/circles',
    title: 'Circles',
    category: 'Arithmetic',
    intuition: 'Every angle in a semicircle is 90°, the angle at the centre is double the angle at the circumference, and opposite angles of a cyclic quadrilateral sum to 180°.',
    rules: [
      'Angle at centre = 2 × angle at circumference on the same arc',
      'Angle in a semicircle = 90° · Tangent is perpendicular (90°) to radius at contact point',
      'Cyclic quadrilateral: opposite angles sum to 180°',
      'Perpendicular from centre to a chord bisects the chord',
    ],
    workedExample: {
      question: 'An arc subtends 110° at the centre of a circle. Find the angle it subtends at the remaining circumference.',
      steps: [
        'Angle at circumference = ½ × angle at centre = 110° ÷ 2 = 55°.',
      ],
      answer: '55°',
    },
    examTrap: 'Always check whether the angle is at the CENTRE (larger, 2θ) or on the CIRCUMFERENCE (half, θ).',
    guideHref: '/guides/maths-and-arithmetic#geometry-trig-di-stats',
    guideLabel: 'Geometry Essentials →',
  },
  'mathematics/geometry/lines-and-angles': {
    id: 'mathematics/geometry/lines-and-angles',
    title: 'Lines & Angles',
    category: 'Arithmetic',
    intuition: 'Complementary pairs sum to 90° (corner), supplementary pairs sum to 180° (straight line), and parallel lines make Z-angles (alternate) and F-angles (corresponding) equal.',
    rules: [
      'Complementary angles sum to 90° · Supplementary angles sum to 180°',
      'Vertically opposite angles are equal · Angles on a straight line sum to 180°',
      'Parallel lines cut by a transversal: corresponding = equal, alternate interior = equal, co-interior sum to 180°',
      'Sum of interior angles of an n-sided polygon = (n − 2) × 180°',
    ],
    workedExample: {
      question: 'An angle is 30° more than its complement. Find the angle.',
      steps: [
        'Let the angle be x; its complement is (90° − x).',
        'x − (90 − x) = 30 → 2x = 120 → x = 60°.',
      ],
      answer: '60°',
    },
    examTrap: 'Don’t confuse Complementary (90° — "C" comes before "S") with Supplementary (180°).',
    guideHref: '/guides/maths-and-arithmetic#geometry-trig-di-stats',
    guideLabel: 'Geometry Essentials →',
  },

  // ── REASONING (10 verbal subtopics + Series + DI) ─────────────────────────
  'reasoning-and-aptitude/verbal-reasoning/coding-decoding': {
    id: 'reasoning-and-aptitude/verbal-reasoning/coding-decoding',
    title: 'Coding-Decoding',
    category: 'Reasoning',
    intuition: 'Write EJOTY (5-10-15-20-25) at the top of your rough sheet — almost every letter code is a constant shift (+k/−k), a reversal, or opposite-pair swap (A↔Z, sum = 27).',
    rules: [
      'EJOTY anchors: E=5, J=10, O=15, T=20, Y=25',
      'Opposite letter pairs always sum to 27 (A+Z = 1+26 = 27, B+Y = 27)',
      'Check 3 patterns in order: uniform shift → alternating shift → reverse word + shift',
    ],
    workedExample: {
      question: 'If SPARK is coded as TQBSL, how is FLAME coded?',
      steps: [
        'Compare letter by letter: S→T (+1), P→Q (+1), A→B (+1), R→S (+1), K→L (+1).',
        'Shift FLAME by +1: F→G, L→M, A→B, M→N, E→F.',
      ],
      answer: 'GMBNF',
    },
    examTrap: 'Check whether the question asks to ENCODE (word → code) or DECODE (code → word — reverse the shift!).',
    guideHref: '/guides/reasoning-aptitude#coding-analogy-classification',
    guideLabel: 'Full Reasoning Guide →',
  },
  'reasoning-and-aptitude/verbal-reasoning/analogy': {
    id: 'reasoning-and-aptitude/verbal-reasoning/analogy',
    title: 'Analogy',
    category: 'Reasoning',
    intuition: 'Turn the first pair A : B into a crisp 1-sentence relationship ("B is the home of A"), then test each option in the EXACT same direction.',
    rules: [
      'Common links: Tool–Worker, Animal–Home, Country–Capital, Study–Subject, Cause–Effect',
      'Preserve direction: if A is the part and B is the whole, C must be the part and D the whole',
      'Number analogies: check n² ± 1, n³ ± 1, ×k ± c, and digit sum',
    ],
    workedExample: {
      question: 'Sty : Pig :: Byre : ?',
      steps: [
        'Sentence: "A Sty is the shelter where a Pig is kept."',
        'A Byre is the shelter where a Cow is kept.',
      ],
      answer: 'Cow',
    },
    examTrap: 'Watch out for reversed-order trap options (e.g. Whole : Part instead of Part : Whole).',
    guideHref: '/guides/reasoning-aptitude#coding-analogy-classification',
    guideLabel: 'Full Reasoning Guide →',
  },
  'reasoning-and-aptitude/verbal-reasoning/classification-odd-one-out': {
    id: 'reasoning-and-aptitude/verbal-reasoning/classification-odd-one-out',
    title: 'Odd One Out (Classification)',
    category: 'Reasoning',
    intuition: 'Don’t look for what makes 1 item special — look for the EXACT shared property that unites the OTHER 3 items.',
    rules: [
      'Number odd-one-out priority: Prime vs Composite → Squares/Cubes → Divisibility → Digit sum',
      'Letter groups: check gaps between letters (using EJOTY) or vowel count',
      'Word groups: test category (all capitals, all metals, all herbivores, etc.)',
    ],
    workedExample: {
      question: 'Find the odd one out: 27, 64, 125, 144.',
      steps: [
        '27 = 3³, 64 = 4³, 125 = 5³ (all perfect cubes).',
        '144 = 12² (a square, not a cube).',
      ],
      answer: '144',
    },
    examTrap: 'Never stop at the first superficial difference (like even vs odd) if 3 options share a stronger rule like perfect cubes or primes.',
    guideHref: '/guides/reasoning-aptitude#coding-analogy-classification',
    guideLabel: 'Full Reasoning Guide →',
  },
  'reasoning-and-aptitude/verbal-reasoning/blood-relations': {
    id: 'reasoning-and-aptitude/verbal-reasoning/blood-relations',
    title: 'Blood Relations',
    category: 'Reasoning',
    intuition: 'Draw a tiny 3-symbol family tree: (+) male, (−) female, (=) married, vertical line (|) for parent→child, horizontal (—) for siblings.',
    rules: [
      'In "Pointing to X, Y said...", ALWAYS start from "my" (the speaker) and work outward',
      'Never assume gender from a name unless the wording confirms male/female',
      '"My father’s only son" = myself (if speaker is male) OR my brother (if speaker is female)',
    ],
    workedExample: {
      question: 'A is the brother of B; B is the sister of C; C is the father of D. How is A related to D?',
      steps: [
        'A (+), B (−), and C (+) are siblings.',
        'C is D’s father, so A is D’s father’s brother.',
      ],
      answer: 'Uncle (paternal)',
    },
    examTrap: 'Read the final question carefully: "How is A related to D?" (Uncle) is the opposite of "How is D related to A?" (Nephew/Niece).',
    guideHref: '/guides/reasoning-aptitude#blood-relations-directions',
    guideLabel: 'Full Reasoning Guide →',
  },
  'reasoning-and-aptitude/verbal-reasoning/direction-sense': {
    id: 'reasoning-and-aptitude/verbal-reasoning/direction-sense',
    title: 'Direction Sense',
    category: 'Reasoning',
    intuition: 'Every Right turn is +90° clockwise (N→E→S→W) and every Left turn is −90° anticlockwise — track Net North–South and Net East–West separately.',
    rules: [
      'Right = clockwise (N→E→S→W) · Left = anticlockwise (N→W→S→E)',
      'Shortest distance from start = √(Net NS² + Net EW²) — watch for 3-4-5, 5-12-13, 8-15-17 triples',
      'Morning sun is in the East (shadows point West); Evening sun is in the West (shadows point East)',
    ],
    workedExample: {
      question: 'A man walks 3 km North, turns right and walks 4 km. How far is he from the starting point?',
      steps: [
        'Net North = 3 km; turning right from North goes East = 4 km.',
        'Distance = √(3² + 4²) = √25 = 5 km (North-East).',
      ],
      answer: '5 km',
    },
    examTrap: 'Check whether the question asks for TOTAL distance walked (3 + 4 = 7 km) or SHORTEST distance from start (5 km).',
    guideHref: '/guides/reasoning-aptitude#blood-relations-directions',
    guideLabel: 'Full Reasoning Guide →',
  },
  'reasoning-and-aptitude/verbal-reasoning/ranking-and-seating': {
    id: 'reasoning-and-aptitude/verbal-reasoning/ranking-and-seating',
    title: 'Ranking & Seating Arrangement',
    category: 'Reasoning',
    intuition: 'For line rank, one person is counted twice (from left AND from right), so always subtract 1. For circular tables facing centre, Right = anticlockwise.',
    rules: [
      'Total in row = Left rank + Right rank − 1',
      'Position from other end = (Total − Given rank) + 1',
      'Circular table facing centre: Left = clockwise, Right = anticlockwise (draw a circle first!)',
    ],
    workedExample: {
      question: 'Ravi is 9th from the left and 16th from the right in a row. How many students are in the row?',
      steps: [
        'Total = Left + Right − 1 = 9 + 16 − 1 = 24.',
      ],
      answer: '24',
    },
    examTrap: 'In circular seating, always check whether people face the CENTRE or face OUTSIDE — facing outside flips left and right!',
    guideHref: '/guides/reasoning-aptitude#seating-ranking-order',
    guideLabel: 'Full Reasoning Guide →',
  },
  'reasoning-and-aptitude/verbal-reasoning/calendar-and-clocks': {
    id: 'reasoning-and-aptitude/verbal-reasoning/calendar-and-clocks',
    title: 'Calendar & Clocks',
    category: 'Reasoning',
    intuition: 'Every 7 days brings back the exact same weekday — so reduce every gap to "odd days" (remainder ÷ 7).',
    rules: [
      'Ordinary year (365 days) = 1 odd day · Leap year (366 days) = 2 odd days',
      'Century years (1900, 2100) are leap ONLY if divisible by 400 (2000 is leap, 1900 is not)',
      'Clock angle between hands at H:M = |30H − 5.5M| (take 360° − θ if reflex)',
    ],
    workedExample: {
      question: 'If 15 August 2011 was Monday, what day was 15 August 2012?',
      steps: [
        '2012 is a leap year and Feb 29 falls between the two dates → +2 odd days.',
        'Monday + 2 days = Wednesday.',
      ],
      answer: 'Wednesday',
    },
    examTrap: 'For leap years, only add 2 odd days if 29 February actually lies BETWEEN the two dates!',
    guideHref: '/guides/reasoning-aptitude#clocks-calendars-visual',
    guideLabel: 'Full Reasoning Guide →',
  },
  'reasoning-and-aptitude/verbal-reasoning/syllogism-and-venn': {
    id: 'reasoning-and-aptitude/verbal-reasoning/syllogism-and-venn',
    title: 'Syllogism & Venn Diagrams',
    category: 'Reasoning',
    intuition: 'Treat statements as absolute truth (even if silly in real life) and draw the simplest circles — a conclusion follows ONLY if it holds in every valid drawing.',
    rules: [
      '"All A are B" → circle A inside circle B (does NOT mean All B are A)',
      '"Some A are B" → overlapping circles (guarantees "Some B are A", NOT "Some A are not B")',
      'Two "Some" statements alone never give a definite link between the outer terms',
    ],
    workedExample: {
      question: 'Statements: All pens are books. Some books are tables. Conclusion: Some pens are tables.',
      steps: [
        'Pens circle sits inside Books circle.',
        'Tables overlaps Books, but might NOT touch Pens at all.',
        'Since it is not guaranteed, the conclusion does NOT follow.',
      ],
      answer: 'Does not follow',
    },
    examTrap: 'Never use outside real-world knowledge — judge ONLY from what the given statements force.',
    guideHref: '/guides/reasoning-aptitude',
    guideLabel: 'Full Reasoning Guide →',
  },
  'reasoning-and-aptitude/verbal-reasoning/mathematical-operations': {
    id: 'reasoning-and-aptitude/verbal-reasoning/mathematical-operations',
    title: 'Mathematical Operations',
    category: 'Reasoning',
    intuition: 'Rewrite the expression with the new symbols FIRST, then strictly apply BODMAS — never evaluate left-to-right.',
    rules: [
      'Substitute EVERY operator before calculating anything',
      'Apply BODMAS strictly after substitution (÷ and × before + and −)',
      'For "which signs to interchange" MCQs, test options where ÷ gives a clean whole number first',
    ],
    workedExample: {
      question: 'If + means × and × means −, evaluate 6 + 4 × 10.',
      steps: [
        'Replace symbols: 6 × 4 − 10.',
        'Apply BODMAS: 24 − 10 = 14.',
      ],
      answer: '14',
    },
    examTrap: 'Don’t do mental substitution on the fly — writing the rewritten equation takes 3 seconds and prevents silly sign flips.',
    guideHref: '/guides/reasoning-aptitude',
    guideLabel: 'Full Reasoning Guide →',
  },
  'reasoning-and-aptitude/verbal-reasoning/dice-and-cubes': {
    id: 'reasoning-and-aptitude/verbal-reasoning/dice-and-cubes',
    title: 'Dice & Cubes',
    category: 'Reasoning',
    intuition: 'Two faces that appear TOGETHER in any view can NEVER be opposite each other — and in an unfolded net, alternate squares in a straight line are opposite.',
    rules: [
      'Standard dice: opposite faces always sum to 7 (1↔6, 2↔5, 3↔4)',
      '1-common-face rule: rotate clockwise from the common face in both views — matching positions are opposite',
      '2-common-face rule: the remaining two unshared faces are opposite each other',
    ],
    workedExample: {
      question: 'In two views of a dice: (1, 2, 3) and (1, 4, 5), which face is opposite to 1?',
      steps: [
        'Faces 2, 3, 4, and 5 are all adjacent to 1.',
        'The only remaining face on a 1–6 dice is 6 → 6 is opposite to 1.',
      ],
      answer: '6',
    },
    examTrap: 'Never assume a dice is "standard" (sum = 7) unless stated or no adjacent pair sums to 7.',
    guideHref: '/guides/reasoning-aptitude#clocks-calendars-visual',
    guideLabel: 'Full Reasoning Guide →',
  },
  'reasoning-and-aptitude/series': {
    id: 'reasoning-and-aptitude/series',
    title: 'Number & Letter Series',
    category: 'Reasoning',
    intuition: 'Write the differences between consecutive numbers right below the series — 80% of MPSC series reveal themselves on the first or second difference row.',
    rules: [
      'Gentle growth → take differences (and differences of differences)',
      'Fast growth → check ×2, ×3, squares (n² ± 1), or cubes (n³ ± 1)',
      'Up-down-up pattern → split into two alternating series (odd positions & even positions)',
    ],
    workedExample: {
      question: 'Find the next number: 2, 6, 12, 20, 30, ?',
      steps: [
        'Differences: +4, +6, +8, +10 (increasing by +2 each step).',
        'Next difference is +12 → 30 + 12 = 42.',
      ],
      answer: '42',
    },
    examTrap: 'When numbers jump up and down, stop looking at adjacent differences and check alternating terms instead.',
    guideHref: '/guides/reasoning-aptitude#series-ejoty-patterns',
    guideLabel: 'Full Reasoning Guide →',
  },
  'reasoning-and-aptitude/data-interpretation': {
    id: 'reasoning-and-aptitude/data-interpretation',
    title: 'Data Interpretation',
    category: 'Reasoning',
    intuition: 'Read the chart units (thousands / lakhs / %) and scan the 4 options before calculating — rough rounding eliminates 3 wrong options fast.',
    rules: [
      'Pie chart: 100% = 360° → 1% = 3.6° and 10% = 36°',
      '% increase = [(New − Old) / Old] × 100',
      'Compare ratios as fractions before multiplying out huge numbers',
    ],
    workedExample: {
      question: 'A sector represents 25% of a pie chart. What is its central angle?',
      steps: [
        'Central angle = 25% of 360° = 360° / 4 = 90°.',
      ],
      answer: '90°',
    },
    examTrap: 'Always check whether the chart axis says "in thousands" or "in %" before reading off raw numbers.',
    guideHref: '/guides/reasoning-aptitude#data-interpretation-decision',
    guideLabel: 'Full Reasoning Guide →',
  },

  // ── ENGLISH GRAMMAR (10 subtopics) ────────────────────────────────────────
  'english/grammar/tenses': {
    id: 'english/grammar/tenses',
    title: 'English Tenses',
    category: 'English Grammar',
    intuition: 'Hunt for the signal/time word first ("since/for", "yesterday", "by tomorrow", "before") — it almost always locks the exact tense immediately.',
    rules: [
      'Finished past time word (yesterday, ago, in 2015) → ALWAYS Simple Past (V2), never Present Perfect',
      '"Since" (starting point) or "for" (duration) up to now → Present Perfect / Perfect Continuous',
      'Two past actions: earlier action = Past Perfect (had + V3), later action = Simple Past (V2)',
    ],
    workedExample: {
      question: 'The train ______ before we reached the station.',
      steps: [
        'Two past events: train leaving happened BEFORE we reached.',
        'Earlier past event takes Past Perfect → had left.',
      ],
      answer: 'had left',
    },
    examTrap: 'Never pair "yesterday" or "last year" with "has/have + V3" ("I have seen him yesterday" is ALWAYS wrong).',
    guideHref: '/guides/tenses-and-voice',
    guideLabel: 'Full Tenses & Voice Guide →',
  },
  'english/grammar/voice': {
    id: 'english/grammar/voice',
    title: 'Active & Passive Voice',
    category: 'English Grammar',
    intuition: 'Passive voice NEVER changes the tense — it simply moves the object to the front and inserts (be-form + V3).',
    rules: [
      'Golden check: Tense stays identical; Continuous adds "being + V3"; Perfect adds "been + V3"',
      'Modals (can/must/should): modal + be + V3',
      'Imperative ("Open the door"): Let + object + be + V3',
    ],
    workedExample: {
      question: 'Change to passive: "Someone is knocking on the door."',
      steps: [
        'Tense is Present Continuous (is knocking) → passive needs is/are + being + V3.',
        'Object "the door" moves to front → "The door is being knocked on."',
      ],
      answer: 'The door is being knocked on.',
    },
    examTrap: 'Eliminate any option that shifts tense (e.g. Present Continuous turned into Simple Past) — passive voice NEVER shifts tense.',
    guideHref: '/guides/tenses-and-voice',
    guideLabel: 'Full Tenses & Voice Guide →',
  },
  'english/grammar/prepositions': {
    id: 'english/grammar/prepositions',
    title: 'Prepositions',
    category: 'English Grammar',
    intuition: 'MPSC tests fixed verb/adjective pairings ("fond of", "proud of", "abstain from", "good at") plus time/place basics (at = exact point, on = day/surface, in = month/enclosed).',
    rules: [
      'Time: at (6 pm, night) · on (Monday, 15 August) · in (July, 2026, morning)',
      'Fixed MPSC favourites: senior/junior/prefer + TO (never "than"); die OF (disease) / FROM (cause)',
      'Between = 2 items · Among = 3 or more · Beside = next to · Besides = in addition to',
    ],
    workedExample: {
      question: 'He is senior ______ me by two years.',
      steps: [
        'Latin comparatives (senior, junior, superior, inferior, prior, prefer) always take "to", never "than".',
      ],
      answer: 'to',
    },
    examTrap: 'Never use a preposition after "discuss", "enter (a room)", "comprise", or "despite" (NO "despite of" or "discuss about").',
    guideHref: '/guides/quick-revision',
    guideLabel: 'English Quick Revision →',
  },
  'english/grammar/articles': {
    id: 'english/grammar/articles',
    title: 'Articles (a / an / the)',
    category: 'English Grammar',
    intuition: 'Choose a vs an strictly by SOUND (not spelling!), and use "the" for anything unique, already mentioned, or superlative.',
    rules: [
      'Sound rule: an hour / an honest man / an MLA (vowel sound) vs a university / a European / a one-rupee note (consonant "y/w" sound)',
      'Use "the" before: rivers, mountain ranges, superlatives, unique objects, musical instruments',
      'Zero article before: languages, meals, games, abstract nouns used generally',
    ],
    workedExample: {
      question: 'He is ______ honest officer and ______ university graduate.',
      steps: [
        '"honest" starts with vowel sound /ɒ/ → an.',
        '"university" starts with consonant sound /juː/ → a.',
      ],
      answer: 'an … a',
    },
    examTrap: 'Never judge a/an by the first letter alone — say the word out loud ("an M.P.", "a union").',
    guideHref: '/guides/quick-revision',
    guideLabel: 'English Quick Revision →',
  },
  'english/grammar/reported-speech': {
    id: 'english/grammar/reported-speech',
    title: 'Direct & Indirect (Reported) Speech',
    category: 'English Grammar',
    intuition: 'When the reporting verb is past ("said"), step the verb one tense back and shift time/place words (today → that day, now → then), EXCEPT for universal truths.',
    rules: [
      'Backshift (after "said"): Present → Past · Simple Past → Past Perfect · will → would · can → could',
      'Universal truths & habits DO NOT change tense ("He said that the earth revolves round the sun")',
      'Questions become statement order (no "did" / no "?" — "asked where I lived", not "asked where did I live")',
    ],
    workedExample: {
      question: 'He said to me, "Where do you live?"',
      steps: [
        'Question → "asked me"; drop "do", backshift "live" → "lived", change "you" → "I".',
      ],
      answer: 'He asked me where I lived.',
    },
    examTrap: 'In indirect questions, NEVER keep the auxiliary verb before the subject ("asked where did I go" is always wrong).',
    guideHref: '/guides/tenses-and-voice',
    guideLabel: 'Full Grammar Guide →',
  },
  'english/grammar/subject-verb-agreement': {
    id: 'english/grammar/subject-verb-agreement',
    title: 'Subject-Verb Agreement',
    category: 'English Grammar',
    intuition: 'Cross out distracting prepositional phrases ("of the boys", "along with his friends") to spot the TRUE subject, then match singular↔singular.',
    rules: [
      'Each / Every / Either / Neither / One of the + plural noun → ALWAYS singular verb',
      'With "as well as / along with / together with" → verb agrees with the FIRST subject',
      'With "either…or / neither…nor / not only…but also" → verb agrees with the NEARER subject',
    ],
    workedExample: {
      question: 'Neither the teacher nor the students ______ present today.',
      steps: [
        'With "neither…nor", match the verb to the nearer subject ("the students" = plural).',
      ],
      answer: 'are / were',
    },
    examTrap: '"The number of…" takes a SINGULAR verb, while "A number of…" takes a PLURAL verb!',
    guideHref: '/guides/quick-revision',
    guideLabel: 'English Quick Revision →',
  },
  'english/grammar/conditionals': {
    id: 'english/grammar/conditionals',
    title: 'Conditionals (If-Clauses)',
    category: 'English Grammar',
    intuition: 'Match the two halves as a fixed pair: Present→will, Past→would, Had+V3→would have+V3.',
    rules: [
      'Type 1 (real future): If + Simple Present, will + V1',
      'Type 2 (imaginary now): If + Simple Past (use "were" for all subjects!), would + V1',
      'Type 3 (past regret): If + had + V3 (or "Had he + V3"), would have + V3',
    ],
    workedExample: {
      question: 'If you had informed me earlier, I ______ you.',
      steps: [
        '"had informed" is Type 3 conditional → main clause needs "would have + V3".',
      ],
      answer: 'would have helped',
    },
    examTrap: 'Never put "will" or "would" inside the "if"-clause itself ("If it will rain…" is always wrong).',
    guideHref: '/guides/tenses-and-voice',
    guideLabel: 'Full Tenses & Voice Guide →',
  },
  'english/grammar/modals': {
    id: 'english/grammar/modals',
    title: 'Modal Verbs',
    category: 'English Grammar',
    intuition: 'Every modal carries a distinct attitude (must = strong obligation, should = advice, might = weak possibility, lest…should = negative purpose) and is ALWAYS followed by bare V1.',
    rules: [
      'Modal + bare V1 (never "must to go" or "can goes")',
      '"Lest" is ALWAYS followed by "should" (never "will" or "not")',
      'Ought + to + V1 · Used + to + V1 (past habit)',
    ],
    workedExample: {
      question: 'Walk carefully lest you ______ fall.',
      steps: [
        'Fixed grammar rule: "lest" always pairs with "should" (and carries no "not").',
      ],
      answer: 'should',
    },
    examTrap: 'Never combine "lest" with "not" ("lest you should not fail" is wrong — "lest" already means "so that…not").',
    guideHref: '/guides/tenses-and-voice',
    guideLabel: 'Full Tenses & Voice Guide →',
  },
  'english/grammar/conjunctions-and-connectors': {
    id: 'english/grammar/conjunctions-and-connectors',
    title: 'Conjunctions & Connectors',
    category: 'English Grammar',
    intuition: 'MPSC tests fixed correlative pairs — memorize the 5 classic pairs and you get free marks every paper.',
    rules: [
      'No sooner … THAN (never "when") · Hardly / Scarcely … WHEN (never "than")',
      'Although / Though … YET or comma (never "but")',
      'Both … AND · Neither … NOR · Either … OR · Not only … BUT ALSO',
    ],
    workedExample: {
      question: 'No sooner had the bell rung ______ the students rushed out.',
      steps: [
        '"No sooner" always pairs strictly with "than" (never "when" or "then").',
      ],
      answer: 'than',
    },
    examTrap: 'Never pair "Although" with "but" in the same sentence, and never mix up "than" vs "when" after "No sooner" vs "Hardly".',
    guideHref: '/guides/quick-revision',
    guideLabel: 'English Quick Revision →',
  },
  'english/grammar/parts-of-speech': {
    id: 'english/grammar/parts-of-speech',
    title: 'Parts of Speech & Question Tags',
    category: 'English Grammar',
    intuition: 'Identify a word’s part of speech by its JOB in the sentence (not in isolation), and for question tags flip positive↔negative using the same auxiliary verb.',
    rules: [
      'Adjective modifies a noun · Adverb modifies a verb, adjective, or another adverb',
      'Question tags: Positive statement → negative tag; Negative statement (incl. hardly/seldom/never) → positive tag',
      '"I am…" → tag is "aren’t I?" · "Let’s…" → tag is "shall we?"',
    ],
    workedExample: {
      question: 'He seldom comes late, ______?',
      steps: [
        '"seldom" makes the statement negative → needs a positive tag.',
        'Simple present "comes" uses auxiliary "does" → "does he?"',
      ],
      answer: 'does he?',
    },
    examTrap: 'Words like "hardly", "scarcely", "seldom", "rarely", and "little" are NEGATIVE — their question tag must be POSITIVE!',
    guideHref: '/guides/quick-revision',
    guideLabel: 'English Quick Revision →',
  },

  // ── ENGLISH VOCABULARY (4 subtopics) ──────────────────────────────────────
  'english/vocabulary/idioms-and-phrases': {
    id: 'english/vocabulary/idioms-and-phrases',
    title: 'Idioms & Phrases',
    category: 'English Vocabulary',
    intuition: 'Idioms are figurative — eliminate the literal word-for-word translation option first, as it is almost always a distractor.',
    rules: [
      'Rule out literal meanings immediately (e.g. "kick the bucket" is never about a real bucket)',
      'Check positive vs negative tone of the idiom against the 4 options',
      'Watch MPSC repeats: "axe to grind", "bolt from the blue", "burn the midnight oil", "spill the beans"',
    ],
    workedExample: {
      question: 'Meaning of "To have an axe to grind":',
      steps: [
        'Eliminate literal tool meanings.',
        'Figurative meaning: having a private selfish motive or personal interest.',
      ],
      answer: 'To have a private selfish motive',
    },
    examTrap: 'Don’t pick an option just because it repeats a word from the idiom — that’s the classic literal distractor.',
    guideHref: '/vocabulary',
    guideLabel: 'Open Vocabulary Builder →',
  },
  'english/vocabulary/one-word-substitution': {
    id: 'english/vocabulary/one-word-substitution',
    title: 'One-Word Substitution',
    category: 'English Vocabulary',
    intuition: 'Break unfamiliar words into Greek/Latin roots — 20 common roots decode hundreds of MPSC one-word questions.',
    rules: [
      '-cide = killing (regicide, homicide) · -phobia = fear · -logy = study of · -cracy = rule by',
      'phil- = love (philanthropist, bibliophile) · mis- = hate (misanthrope, misogynist)',
      'omni- = all (omnipotent, omnipresent, omniscient) · poly- = many · mono- = one',
    ],
    workedExample: {
      question: 'One who loves mankind:',
      steps: [
        'phil- (love) + anthrop- (mankind) → Philanthropist.',
      ],
      answer: 'Philanthropist',
    },
    examTrap: 'Watch phil- (love) vs mis- (hate) and -ist (person) vs -y (practice/study).',
    guideHref: '/vocabulary',
    guideLabel: 'Open Vocabulary Builder →',
  },
  'english/vocabulary/synonyms': {
    id: 'english/vocabulary/synonyms',
    title: 'Synonyms',
    category: 'English Vocabulary',
    intuition: 'Match both part of speech AND positive/negative/neutral tone — even if you’ve only half-heard the word, tone eliminates 2–3 options.',
    rules: [
      'Match part of speech: adjective→adjective, verb→verb, noun→noun',
      'Use prefixes: bene-/eu- (good), mal-/dys- (bad), dis-/un-/in- (opposite)',
      'If two options are exact synonyms of each other, neither can be the single right answer!',
    ],
    workedExample: {
      question: 'Choose the synonym of "EXPEDITIOUS":',
      steps: [
        'Root "expedite" = speed up → tone is fast/prompt.',
      ],
      answer: 'Prompt / Speedy',
    },
    examTrap: 'Check the instruction! Many students pick a synonym when the question actually asked for an ANTONYM.',
    guideHref: '/vocabulary',
    guideLabel: 'Open Vocabulary Builder →',
  },
  'english/vocabulary/antonyms': {
    id: 'english/vocabulary/antonyms',
    title: 'Antonyms',
    category: 'English Vocabulary',
    intuition: 'First identify the word’s tone (+ / −) and rough meaning, then look for the option with the exact OPPOSITE polarity.',
    rules: [
      'Positive word → look for a negative opposite (and vice versa)',
      'If 3 options share the same meaning/tone as the prompt, the 1 odd option is the antonym',
      'Keep the same part of speech',
    ],
    workedExample: {
      question: 'Choose the antonym of "BENEVOLENT":',
      steps: [
        'bene- = good/kind (+) → opposite starts with mal- (bad/cruel −) → Malevolent.',
      ],
      answer: 'Malevolent',
    },
    examTrap: 'The #1 mistake is selecting a SYNONYM listed among the options — always re-check whether the prompt says "opposite".',
    guideHref: '/vocabulary',
    guideLabel: 'Open Vocabulary Builder →',
  },
}

export function getConceptCard(
  subtopicId?: string | null,
  topicId?: string | null,
): ConceptCardData | null {
  if (subtopicId && CONCEPT_CARDS[subtopicId]) return CONCEPT_CARDS[subtopicId]
  if (topicId && CONCEPT_CARDS[topicId]) return CONCEPT_CARDS[topicId]
  return null
}
