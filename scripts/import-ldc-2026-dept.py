#!/usr/bin/env python3
"""Parse, crop figures, classify, and generate idempotent SQL for the 8 Nov/Dec 2026 Departmental LDC papers.

Papers covered (all linked to collection `ldc` v2 with official rules: 180 min, +2 / -0.6667):
  1. LDC Irrigation & Water Resources Deptt. (Nov 2026) — Paper I (75 MCQs + B1 Essay + B2 Comprehension)
  2. LDC Irrigation & Water Resources Deptt. (Nov 2026) — Paper II (100 MCQs + 6 figures)
  3. LDC Directorate of Science & Technology (Nov 2026) — Paper I (75 MCQs + B1 Essay + B2 Comprehension)
  4. LDC Directorate of Science & Technology (Nov 2026) — Paper II (100 MCQs + 4 figures)
  5. LDC GAD Aviation Wing (Nov 2026) — Paper I (75 MCQs + B1 Essay + B2 Comprehension)
  6. LDC GAD Aviation Wing (Nov 2026) — Paper II (100 MCQs + 10 figures)
  7. LDC (PE) School Education Deptt. (Dec 2026) — Paper I (75 MCQs + B1 Essay + B2 Comprehension)
  8. LDC (PE) School Education Deptt. (Dec 2026) — Paper II (100 MCQs + 5 figures)
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
from pathlib import Path

import pymupdf
from PIL import Image

BASE = Path("/home/hruaia/workspace/projects/personal/finna/intake/ldc_2026_dept")
LETTER_TO_IDX = {"a": 0, "b": 1, "c": 2, "d": 3}

CYRILLIC_MAP = str.maketrans({
    "А": "A", "В": "B", "С": "C", "Е": "E", "Н": "H", "К": "K",
    "М": "M", "О": "O", "Р": "P", "Т": "T", "Х": "X",
    "а": "a", "с": "c", "е": "e", "о": "o", "р": "p", "х": "x",
    "\uf0ae": "→", "\uf0d6": "√", "\uf02b": "+", "\uf02d": "−",
    "\uf0b4": "×", "\uf0b8": "÷", "\uf03d": "=", "\uf028": "(", "\uf029": ")",
})

PAPERS = [
    {
        "file": "ldc-iwr-nov-2026-paper-i.pdf",
        "exam_name": "Lower Division Clerk under Irrigation & Water Resources Department (November 2026)",
        "paper_number": "Paper-I",
        "paper_subject": "General Knowledge, General English, Essay & Comprehension",
        "display_title": "LDC Irrigation & Water Resources (Nov 2026) — Paper I",
        "year": 2026,
        "month": "November",
        "expected_mcqs": 75,
        "has_part_b": True,
        "mode": "native",
    },
    {
        "file": "ldc-iwr-nov-2026-paper-ii.pdf",
        "exam_name": "Lower Division Clerk under Irrigation & Water Resources Department (November 2026)",
        "paper_number": "Paper-II",
        "paper_subject": "Computer Knowledge, Simple Arithmetic, General Intelligence & Reasoning",
        "display_title": "LDC Irrigation & Water Resources (Nov 2026) — Paper II",
        "year": 2026,
        "month": "November",
        "expected_mcqs": 100,
        "has_part_b": False,
        "mode": "native",
    },
    {
        "file": "ldc-science-tech-nov-2026-paper-i.pdf",
        "exam_name": "Lower Division Clerk under Directorate of Science & Technology Department (November 2026)",
        "paper_number": "Paper-I",
        "paper_subject": "General Knowledge, General English, Essay & Comprehension",
        "display_title": "LDC Science & Technology (Nov 2026) — Paper I",
        "year": 2026,
        "month": "November",
        "expected_mcqs": 75,
        "has_part_b": True,
        "mode": "native",
    },
    {
        "file": "ldc-science-tech-nov-2026-paper-ii.pdf",
        "exam_name": "Lower Division Clerk under Directorate of Science & Technology Department (November 2026)",
        "paper_number": "Paper-II",
        "paper_subject": "Computer Knowledge, Simple Arithmetic, General Intelligence & Reasoning",
        "display_title": "LDC Science & Technology (Nov 2026) — Paper II",
        "year": 2026,
        "month": "November",
        "expected_mcqs": 100,
        "has_part_b": False,
        "mode": "native",
    },
    {
        "file": "ldc-gad-aviation-nov-2026-paper-i.pdf",
        "exam_name": "Lower Division Clerk under General Administration Department, Aviation Wing (November 2026)",
        "paper_number": "Paper-I",
        "paper_subject": "General Knowledge, General English, Essay & Comprehension",
        "display_title": "LDC GAD Aviation Wing (Nov 2026) — Paper I",
        "year": 2026,
        "month": "November",
        "expected_mcqs": 75,
        "has_part_b": True,
        "mode": "native",
    },
    {
        "file": "ldc-gad-aviation-nov-2026-paper-ii.pdf",
        "exam_name": "Lower Division Clerk under General Administration Department, Aviation Wing (November 2026)",
        "paper_number": "Paper-II",
        "paper_subject": "Computer Knowledge, Simple Arithmetic, General Intelligence & Reasoning",
        "display_title": "LDC GAD Aviation Wing (Nov 2026) — Paper II",
        "year": 2026,
        "month": "November",
        "expected_mcqs": 100,
        "has_part_b": False,
        "mode": "native",
    },
    {
        "file": "ldc-school-education-dec-2026-paper-i.pdf",
        "exam_name": "Lower Division Clerk (PE) under School Education Department (December 2026)",
        "paper_number": "Paper-I",
        "paper_subject": "General Knowledge, General English, Essay & Comprehension",
        "display_title": "LDC (PE) School Education (Dec 2026) — Paper I",
        "year": 2026,
        "month": "December",
        "expected_mcqs": 75,
        "has_part_b": True,
        "mode": "scan_red",
    },
    {
        "file": "ldc-school-education-dec-2026-paper-ii.pdf",
        "exam_name": "Lower Division Clerk (PE) under School Education Department (December 2026)",
        "paper_number": "Paper-II",
        "paper_subject": "Computer Knowledge, Simple Arithmetic, General Intelligence & Reasoning",
        "display_title": "LDC (PE) School Education (Dec 2026) — Paper II",
        "year": 2026,
        "month": "December",
        "expected_mcqs": 100,
        "has_part_b": False,
        "mode": "scan_green",
    },
]

# Exact verified figure crop rects: (pdf_filename, 1-indexed page, [x0, y0, x1, y1], [qnums...])
FIGURE_CROPS = [
    # I&WR Paper-II
    ("ldc-iwr-nov-2026-paper-ii.pdf", 13, [76, 72, 405, 223], [69]),
    ("ldc-iwr-nov-2026-paper-ii.pdf", 13, [85, 378, 355, 520], [70, 71]),
    ("ldc-iwr-nov-2026-paper-ii.pdf", 14, [72, 105, 312, 313], [72, 73, 74]),
    ("ldc-iwr-nov-2026-paper-ii.pdf", 15, [78, 96, 470, 236], [75]),
    ("ldc-iwr-nov-2026-paper-ii.pdf", 15, [78, 518, 174, 608], [77]),
    ("ldc-iwr-nov-2026-paper-ii.pdf", 18, [68, 74, 180, 346], [90]),
    # Science & Tech Paper-II
    ("ldc-science-tech-nov-2026-paper-ii.pdf", 12, [65, 500, 392, 721], [69, 70, 71]),
    ("ldc-science-tech-nov-2026-paper-ii.pdf", 13, [78, 304, 318, 441], [72, 73]),
    ("ldc-science-tech-nov-2026-paper-ii.pdf", 18, [64, 86, 326, 255], [99]),
    ("ldc-science-tech-nov-2026-paper-ii.pdf", 18, [64, 368, 245, 484], [100]),
    # School Education Paper-II
    ("ldc-school-education-dec-2026-paper-ii.pdf", 9, [72, 582, 238, 654], [54]),
    ("ldc-school-education-dec-2026-paper-ii.pdf", 15, [72, 595, 175, 676], [91]),
    ("ldc-school-education-dec-2026-paper-ii.pdf", 16, [82, 82, 430, 234], [92]),
    ("ldc-school-education-dec-2026-paper-ii.pdf", 16, [82, 336, 226, 408], [93]),
    ("ldc-school-education-dec-2026-paper-ii.pdf", 17, [68, 388, 152, 488], [100]),
    # GAD Aviation Paper-II
    ("ldc-gad-aviation-nov-2026-paper-ii.pdf", 13, [78, 88, 454, 342], [69, 70]),
    ("ldc-gad-aviation-nov-2026-paper-ii.pdf", 14, [72, 102, 474, 342], [71, 72, 73]),
    ("ldc-gad-aviation-nov-2026-paper-ii.pdf", 15, [78, 86, 402, 232], [74, 75]),
    ("ldc-gad-aviation-nov-2026-paper-ii.pdf", 17, [78, 182, 224, 282], [86]),
    ("ldc-gad-aviation-nov-2026-paper-ii.pdf", 19, [78, 82, 195, 214], [95]),
    ("ldc-gad-aviation-nov-2026-paper-ii.pdf", 19, [78, 316, 318, 410], [96]),
    ("ldc-gad-aviation-nov-2026-paper-ii.pdf", 19, [78, 508, 250, 594], [97]),
    ("ldc-gad-aviation-nov-2026-paper-ii.pdf", 20, [64, 88, 468, 172], [98]),
    ("ldc-gad-aviation-nov-2026-paper-ii.pdf", 20, [64, 272, 326, 404], [99]),
    ("ldc-gad-aviation-nov-2026-paper-ii.pdf", 20, [64, 502, 305, 565], [100]),
]

# Hand-verified patches against original PDF page screenshots (fixing Equation Editor fractions,
# missing rupee symbols, underlined-word clarity, and scanned OCR artifacts).
PATCHES: dict[tuple[str, int], dict] = {
    # --- I&WR Paper I ---
    ("ldc-iwr-nov-2026-paper-i.pdf", 56): {"question": "Choose the grammatically correct sentence:"},
    ("ldc-iwr-nov-2026-paper-i.pdf", 57): {"question": "Choose the grammatically correct sentence:"},
    ("ldc-iwr-nov-2026-paper-i.pdf", 58): {"question": "Choose the grammatically correct sentence:"},
    ("ldc-iwr-nov-2026-paper-i.pdf", 74): {
        "question": "Identify the part of speech of the underlined word: She sings *beautifully*.",
    },
    # --- I&WR Paper II ---
    ("ldc-iwr-nov-2026-paper-ii.pdf", 52): {
        "question": "The value of the expression: 5/8 of 4.8 + 3.6 ÷ 0.4 − (2½ − 1¼) × 1.6 + √1.44 is:",
        "options": ["11.2", "10.2", "11", "10"],
        "answer": "a",
    },
    ("ldc-iwr-nov-2026-paper-ii.pdf", 53): {
        "question": "If x = (√5 + 1)/(√5 − 1) and y = (√5 − 1)/(√5 + 1), then the value of x² + y² is:",
        "options": ["5", "6", "7", "8"],
        "answer": "c",
    },
    ("ldc-iwr-nov-2026-paper-ii.pdf", 56): {
        "question": "X, Y and Z enter into a partnership. X invests some money at the beginning, Y invests double the amount after six months and Z invests thrice the amount after eight months. If the annual profit is ₹27000, what is the amount of Z’s share?",
        "options": ["₹8625", "₹9000", "₹10800", "₹11250"],
    },
    ("ldc-iwr-nov-2026-paper-ii.pdf", 57): {
        "options": ["10%", "9%", "9 1/11 %", "10 1/11 %"],
        "answer": "c",
    },
    ("ldc-iwr-nov-2026-paper-ii.pdf", 61): {
        "question": "Simple interest on a certain sum for 6 years is 12/25 of the sum. What is the rate of interest?",
    },
    ("ldc-iwr-nov-2026-paper-ii.pdf", 62): {
        "question": "If the compound interest on a sum of money at 5% per annum for 2 years is ₹820, what is the simple interest on the same principal at the same rate and for the same duration?",
        "options": ["₹750", "₹800", "₹840", "₹850"],
    },
    ("ldc-iwr-nov-2026-paper-ii.pdf", 63): {
        "question": "Two men can complete a piece of work in 3 days while 3 women can complete the same work in 4 days and 4 children can complete the same work in 6 days. In how many days 1 man, 1 woman and 1 child can complete the same work?",
        "options": ["24/7", "25/7", "29/9", "31/9"],
        "answer": "a",
    },
    ("ldc-iwr-nov-2026-paper-ii.pdf", 68): {
        "question": "A man from the top of a 100 m high tower sees a car moving towards the tower at an angle of depression 30°. After sometime, the angle of depression becomes 60°. The distance travelled by the car during this time is:",
        "options": ["100/√3 m", "100√3 m", "200/√3 m", "200√3 m"],
        "answer": "c",
    },
    ("ldc-iwr-nov-2026-paper-ii.pdf", 69): {
        "question": "The line graph below shows the annual revenue (in Crores of ₹) of Company X from 2021 to 2025:\nWhat is the percentage increase in Company X’s revenue from 2021 to 2025?",
    },
    ("ldc-iwr-nov-2026-paper-ii.pdf", 72): {
        "question": "Calculate the difference in funding (in ₹) allocated between the Education sector and the Public Safety sector.",
        "direction": "The following pie chart represents the annual budget allocation (totaling ₹36,00,000) for a municipal corporation. Use the information to answer the questions.",
    },
    ("ldc-iwr-nov-2026-paper-ii.pdf", 73): {
        "direction": "The following pie chart represents the annual budget allocation (totaling ₹36,00,000) for a municipal corporation. Use the information to answer the questions.",
    },
    ("ldc-iwr-nov-2026-paper-ii.pdf", 74): {
        "direction": "The following pie chart represents the annual budget allocation (totaling ₹36,00,000) for a municipal corporation. Use the information to answer the questions.",
    },
    ("ldc-iwr-nov-2026-paper-ii.pdf", 75): {
        "options": ["500", "520", "540", "600"],
        "answer": "b",
    },
    ("ldc-iwr-nov-2026-paper-ii.pdf", 90): {
        "options": ["Diagram (a)", "Diagram (b)", "Diagram (c)", "Diagram (d)"],
        "answer": "a",
    },
    ("ldc-iwr-nov-2026-paper-ii.pdf", 91): {
        "question": "If ‘+’ means ‘×’, ‘×’ means ‘−’, ‘−’ means ‘÷’, and ‘÷’ means ‘+’, then 16 × 6 − 3 ÷ 2 + 4 = ?",
        "options": ["6", "10", "20", "22"],
        "answer": "d",
    },
    # --- Science & Tech Paper I ---
    ("ldc-science-tech-nov-2026-paper-i.pdf", 54): {
        "question": "Identify the parts of speech of the underlined word: “Hurrah! Spain are *world* champions.”",
    },
    ("ldc-science-tech-nov-2026-paper-i.pdf", 55): {
        "question": "Identify the parts of speech of the underlined word: “The *happy* children played in the park”",
    },
    # --- Science & Tech Paper II ---
    ("ldc-science-tech-nov-2026-paper-ii.pdf", 52): {
        "question": "What is the digit in the unit’s place of the number represented by (7⁹⁵ − 3⁵⁸)?",
    },
    ("ldc-science-tech-nov-2026-paper-ii.pdf", 59): {
        "question": "If an article is sold for ₹178 at a loss of 11%, what should be its selling price in order to earn a profit of 11%?",
        "options": ["₹178", "₹200", "₹222", "₹240"],
    },
    ("ldc-science-tech-nov-2026-paper-ii.pdf", 61): {
        "question": "Mr. Sanga and Ms. Rini together invested ₹45700 in a business. At the end of the year, out of a total profit of ₹5000, Sanga’s share was ₹1900. What was his investment?",
        "options": ["₹17100", "₹17366", "₹17435", "₹17950"],
    },
    ("ldc-science-tech-nov-2026-paper-ii.pdf", 64): {
        "question": "At what rate of compound interest per annum, a sum of ₹1200 becomes ₹1348.32 in 2 years?",
    },
    ("ldc-science-tech-nov-2026-paper-ii.pdf", 65): {
        "options": ["196√3 cm²", "392√3 cm²", "196√2 cm²", "196 cm²"],
    },
    ("ldc-science-tech-nov-2026-paper-ii.pdf", 68): {
        "options": ["30°", "45°", "60°", "90°"],
    },
    ("ldc-science-tech-nov-2026-paper-ii.pdf", 69): {
        "question": "The Pie Chart below shows the percentage of income of 6 family members A, B, C, D, E and F. Study the data carefully and answer the following questions. Total monthly income of the family is ₹80000.\nHow much more does A earn than E?",
        "options": ["₹2800", "₹3000", "₹4000", "₹3200"],
    },
    ("ldc-science-tech-nov-2026-paper-ii.pdf", 70): {
        "question": "If the total expenditure of the family on 5 (five) items is ₹47000, find the difference of average income of the family (excluding F) and the average expenditure of the family (Refer to Chart 1.1)",
        "options": ["₹3200", "₹3000", "₹3400", "₹2800"],
    },
    ("ldc-science-tech-nov-2026-paper-ii.pdf", 71): {
        "question": "If the expenditure on Item 1 and Item 2 is ₹15000 and ₹9000 respectively, what is the ratio of total income of A and E together and the total expenditure on Item 1 and Item 2? (Refer to Chart 1.1)",
    },
    ("ldc-science-tech-nov-2026-paper-ii.pdf", 72): {
        "question": "Study the table and answer the following questions. The table shows the number of Hindi, English and Mizo books sold by five shops A, B, C, D and E. The Selling Price of each English book is ₹150 and of each Mizo book is ₹200.\nFind the average number of English books sold by all five shops.",
    },
    ("ldc-science-tech-nov-2026-paper-ii.pdf", 75): {
        "options": ["5040", "2520", "4900", "4920"],
        "answer": "b",
    },
    # --- GAD Aviation Paper I ---
    ("ldc-gad-aviation-nov-2026-paper-i.pdf", 72): {
        "question": "Choose the word that best replaces the underlined word.\nThe committee decided to *postpone* the meeting until all members were available.",
    },
    # --- GAD Aviation Paper II ---
    ("ldc-gad-aviation-nov-2026-paper-ii.pdf", 27): {
        "question": "Which formatting option is commonly used to write chemical formulas such as CO₂?",
    },
    ("ldc-gad-aviation-nov-2026-paper-ii.pdf", 53): {
        "question": "Arrange the following fractions in decreasing order: 3/5, 7/9, 11/13, 4/3.",
        "options": [
            "11/13, 7/9, 3/5, 4/3",
            "4/3, 3/5, 11/13, 7/9",
            "4/3, 11/13, 7/9, 3/5",
            "4/3, 3/5, 7/9, 11/13",
        ],
        "answer": "c",
    },
    ("ldc-gad-aviation-nov-2026-paper-ii.pdf", 54): {
        "question": "Solve √(13² + 28 ÷ 4 − (3)³ + 107) = ?",
        "options": ["16", "4", "256", "12"],
        "answer": "a",
    },
    ("ldc-gad-aviation-nov-2026-paper-ii.pdf", 67): {
        "question": "The volume of a cuboid is 1989 cm³. Its length is 17 cm while its breadth is 13 cm. Find its height.",
    },
    ("ldc-gad-aviation-nov-2026-paper-ii.pdf", 75): {
        "options": ["2012", "2013", "2014", "2015"],
        "answer": "b",
    },
    # --- School Education Paper I (scanned OCR polish) ---
    ("ldc-school-education-dec-2026-paper-i.pdf", 7): {
        "question": "Which newspaper was founded by Mahatma Gandhi in South Africa in 1903?",
    },
    ("ldc-school-education-dec-2026-paper-i.pdf", 14): {
        "options": ["Congress (R)", "Congress (O)", "Swatantra Party", "Bharatiya Kranti Dal"],
    },
    ("ldc-school-education-dec-2026-paper-i.pdf", 23): {
        "options": [
            "Sea-surface temperature below 20°C",
            "Strong vertical wind shear",
            "Sea-surface temperature generally above 26.5°C",
            "Location immediately over the equator",
        ],
    },
    ("ldc-school-education-dec-2026-paper-i.pdf", 26): {
        "question": "Which Indian city is popularly known as the 'Detroit of India' due to its concentration of automobile manufacturing industries?",
    },
    ("ldc-school-education-dec-2026-paper-i.pdf", 29): {
        "options": [
            "Foreign Direct Investment",
            "Foreign Portfolio Investment",
            "Export of software services",
            "External commercial borrowings",
        ],
    },
    ("ldc-school-education-dec-2026-paper-i.pdf", 32): {
        "options": [
            "Other deposits with RBI",
            "Time deposits with banks",
            "Post Office savings deposits",
            "Government securities",
        ],
    },
    ("ldc-school-education-dec-2026-paper-i.pdf", 33): {
        "question": "Which of the following statements correctly describes the Standing Deposit Facility (SDF) introduced by the Reserve Bank of India?",
    },
    ("ldc-school-education-dec-2026-paper-i.pdf", 35): {
        "options": [
            "One-sixth of that on Earth",
            "One-fourth of that on Earth",
            "Half of that on Earth",
            "Twice that on Earth",
        ],
    },
    ("ldc-school-education-dec-2026-paper-i.pdf", 38): {
        "options": ["Alpha particles", "Beta particles", "Gamma rays", "All have equal penetrating power"],
    },
    ("ldc-school-education-dec-2026-paper-i.pdf", 42): {
        "options": ["Red blood cells", "Platelets", "Neutrophils", "B lymphocytes"],
    },
    ("ldc-school-education-dec-2026-paper-i.pdf", 50): {
        "question": "What was the designation of R.D. Pradhan when he signed the Mizoram Peace Accord of 1986, Memorandum of Settlement on behalf of the Government of India?",
    },
    ("ldc-school-education-dec-2026-paper-i.pdf", 55): {
        "options": [
            "Only during prosperous and happy times",
            "Under all circumstances, both good and bad",
            "Through physical hardships only",
            "Selectively and conditionally",
        ],
    },
    ("ldc-school-education-dec-2026-paper-i.pdf", 56): {
        "options": [
            "He must run fast and catch the train.",
            "If he wants to catch the train, he must run fast.",
            "He is running fast so that he catches the train.",
            "Catching the train requires him to run fast.",
        ],
    },
    ("ldc-school-education-dec-2026-paper-i.pdf", 61): {
        "options": [
            "She asked me where am I going.",
            "She asked me where I was going.",
            "She told me where I was going.",
            "She asked me where were you going.",
        ],
    },
    ("ldc-school-education-dec-2026-paper-i.pdf", 63): {
        "question": 'Convert the speech: He said, "Alas! I have lost my purse."',
    },
    ("ldc-school-education-dec-2026-paper-i.pdf", 70): {
        "question": 'Change the voice: "The beggar was laughed at by the children."',
    },
    ("ldc-school-education-dec-2026-paper-i.pdf", 71): {
        "question": 'Choose the correct verb form: "Either the captain or his men _______ responsible for the delay."',
    },
    ("ldc-school-education-dec-2026-paper-i.pdf", 72): {
        "question": 'Complete the conditional sentence: "If you had informed me earlier, I _______ you."',
    },
    ("ldc-school-education-dec-2026-paper-i.pdf", 74): {
        "question": 'Choose the correct word: "There were _______ than twenty students in the class."',
    },
    ("ldc-school-education-dec-2026-paper-i.pdf", 75): {
        "question": 'Fill in the blank: "The girl _______ you met yesterday is my cousin."',
    },
    # --- School Education Paper II (scanned OCR polish) ---
    ("ldc-school-education-dec-2026-paper-ii.pdf", 6): {
        "question": "Which input technology is commonly used by banks to read characters printed with magnetic ink on cheques?",
    },
    ("ldc-school-education-dec-2026-paper-ii.pdf", 19): {
        "options": ["Ctrl + N", "Ctrl + O", "Ctrl + W", "Ctrl + F"],
    },
    ("ldc-school-education-dec-2026-paper-ii.pdf", 27): {
        "question": "Which option is used to insert a special character, such as a copyright symbol (©), into a Word document?",
    },
    ("ldc-school-education-dec-2026-paper-ii.pdf", 28): {
        "options": ["Table Styles", "Conditional formatting", "Quick Styles", "Format Painter"],
    },
    ("ldc-school-education-dec-2026-paper-ii.pdf", 29): {
        "question": "In a Mail Merge operation, what is the primary function of the data source?",
    },
    ("ldc-school-education-dec-2026-paper-ii.pdf", 30): {
        "options": ["H₂O", "X²", "CO₂", "A"],
    },
    ("ldc-school-education-dec-2026-paper-ii.pdf", 33): {
        "options": ["A1", "$A$1", "$A1", "$AB$1"],
    },
    ("ldc-school-education-dec-2026-paper-ii.pdf", 36): {
        "options": ["MODE()", "MEDIAN()", "COUNT()", "ROUND()"],
    },
    ("ldc-school-education-dec-2026-paper-ii.pdf", 52): {
        "question": "(27)² − x² = 4132 − 3764. Find the value of x.",
    },
    ("ldc-school-education-dec-2026-paper-ii.pdf", 53): {
        "question": "Simplify 60 ÷ 5 × (16 − 8 ÷ 2) ÷ 4",
        "options": ["33", "34", "35", "36"],
    },
    ("ldc-school-education-dec-2026-paper-ii.pdf", 54): {
        "question": "3x / (1 + 1 / (1 + x / (1 − x))) = 3. The value of x is:",
        "options": ["1", "2", "3", "4"],
    },
    ("ldc-school-education-dec-2026-paper-ii.pdf", 56): {
        "options": ["43", "47", "53", "63"],
    },
    ("ldc-school-education-dec-2026-paper-ii.pdf", 57): {
        "question": "Simplify the expression: (√3 + 1)/(√3 − 1)",
        "options": ["(√3 + 2)/2", "√3 + 2", "2/(√3 + 2)", "1/(√3 + 2)"],
    },
    ("ldc-school-education-dec-2026-paper-ii.pdf", 60): {
        "options": ["10%", "10 1/11%", "9 1/11%", "10 1/9%"],
    },
    ("ldc-school-education-dec-2026-paper-ii.pdf", 63): {
        "question": "A sum of money is distributed among A, B, C and D in the ratio of 5:2:4:3. If C gets Rs 2000 more than D, what is the share of B?",
    },
    ("ldc-school-education-dec-2026-paper-ii.pdf", 69): {
        "options": ["8½ days", "10½ days", "12½ days", "14 days"],
    },
    ("ldc-school-education-dec-2026-paper-ii.pdf", 72): {
        "options": ["25%", "40%", "42%", "44%"],
    },
    ("ldc-school-education-dec-2026-paper-ii.pdf", 75): {
        "question": "X started a business by investing Rs. 25,000. After eight months, Y joined X with a capital of Rs. 30,000. After 2 years, they earned a profit of Rs. 18,000. What was the share of X in the profit?",
        "options": ["Rs. 10,000", "Rs. 12,000", "Rs. 16,000", "Rs. 20,000"],
    },
    ("ldc-school-education-dec-2026-paper-ii.pdf", 78): {
        "question": "Facing a man, Thuama said, 'Your son is my son's uncle'. How is the man related to Thuama?",
        "options": ["Brother", "Uncle", "Grandfather", "Father"],
    },
    ("ldc-school-education-dec-2026-paper-ii.pdf", 82): {
        "options": ["Only I follows", "Only II follows", "I and II follows", "Neither I nor II follows"],
    },
    ("ldc-school-education-dec-2026-paper-ii.pdf", 90): {
        "question": "Which one set of letters when sequentially placed at the gaps in the given letter series shall complete it?\n_ bc _ ca _ aba _ c _ ca",
        "options": ["abcbb", "bbbcc", "baaba", "abbcc"],
    },
    ("ldc-school-education-dec-2026-paper-ii.pdf", 91): {
        "question": "Fill the missing character.",
    },
    ("ldc-school-education-dec-2026-paper-ii.pdf", 92): {
        "question": "Select the figure that will come next in the following series.",
        "options": ["a", "b", "c", "d"],
    },
    ("ldc-school-education-dec-2026-paper-ii.pdf", 93): {
        "question": "Two positions of a dice are shown below. Which number will appear on the face opposite to the face with the number 5?",
        "options": ["3", "2", "6", "4"],
    },
    ("ldc-school-education-dec-2026-paper-ii.pdf", 96): {
        "question": "If 3/5 of a number is 72. Then 7/8 of that number is:?",
        "options": ["72", "102", "105", "110"],
    },
}

# Verified Part-B Conventional Type (Essay 20m + English Comprehension 30m) for the 4 Paper-Is
PART_B_ITEMS: dict[str, list[dict]] = {
    "ldc-iwr-nov-2026-paper-i.pdf": [
        {
            "qnum": "B1",
            "page": 14,
            "marks": 20,
            "essay_kind": "essay",
            "question": (
                "Write an essay on any ONE of the following topics:\n"
                "(a) The Importance of Education in Our Life\n"
                "(b) Uses and Misuses of Mobile Phones\n"
                "(c) Environmental Protection and Our Responsibility\n"
                "(d) Tourism in Mizoram: Opportunities and Challenges"
            ),
            "passage": None,
        },
        {
            "qnum": "B2",
            "page": 14,
            "marks": 30,
            "essay_kind": "comprehension",
            "passage": (
                "Time is one of the most valuable resources in human life. Unlike money or material possessions, "
                "time once lost can never be recovered. Every person, whether rich or poor, young or old, has the "
                "same twenty-four hours in a day. What makes the difference is how people use those hours.\n\n"
                "A successful person usually understands the value of time and tries to use it wisely. Students who "
                "manage their time properly can balance their studies, rest, recreation and other activities. On the "
                "other hand, a student who regularly postpones important work may find it difficult to complete tasks on time.\n\n"
                "Time management does not mean that a person must work continuously without taking rest. Rest and "
                "recreation are also necessary for a healthy and productive life. Good time management means deciding "
                "what is important, giving sufficient time to each activity and avoiding unnecessary delays.\n\n"
                "One common reason for wasting time is excessive use of mobile phones and social media. Although these "
                "technologies can be useful, spending too much time on them can distract people from their responsibilities. "
                "Another reason is the habit of postponing work. A task that appears difficult may be delayed repeatedly until it becomes urgent.\n\n"
                "Punctuality is another important aspect of respecting time. A punctual person values not only his or her "
                "own time but also the time of others. Arriving on time for school, work or appointments shows discipline and responsibility.\n\n"
                "Learning to use time wisely is therefore an important life skill. People who value time are more likely "
                "to achieve their goals and maintain a balanced life. Proper use of time does not guarantee success by itself, "
                "but it creates an important foundation for achieving it."
            ),
            "question": (
                "Read the passage given below and answer the questions that follow (Q.2–10):\n"
                "2. What is one important difference between time and money? (3)\n"
                "3. How can proper time management help students? (3)\n"
                "4. What does good time management mean according to the passage? (4)\n"
                "5. Mention two reasons why people waste time. (4)\n"
                "6. Why is punctuality considered important? (3)\n"
                "7. Give a suitable title to the passage and explain why you chose it. (3)\n"
                "8. Find words from the passage which mean the following: (2×2=4)\n"
                "   (a) putting off something until later\n"
                "   (b) being on time\n"
                "9. State whether the following statements are True or False according to the passage: (3×1=3)\n"
                "   (a) Every person has the same number of hours in a day.\n"
                "   (b) Good time management means working continuously without rest.\n"
                "   (c) Excessive use of social media can waste time.\n"
                "10. What is the main message of the passage? (3)"
            ),
        },
    ],
    "ldc-science-tech-nov-2026-paper-i.pdf": [
        {
            "qnum": "B1",
            "page": 13,
            "marks": 20,
            "essay_kind": "essay",
            "question": (
                "Write an essay on any one of the following topics:\n"
                "(a) Youth Unemployment and its Consequences\n"
                "(b) Gender Equality and Women Empowerment in Modern Mizoram\n"
                "(c) The Role of Education in Social Development\n"
                "(d) Tourism and its Role in the Economic Development of Mizoram"
            ),
            "passage": None,
        },
        {
            "qnum": "B2",
            "page": 14,
            "marks": 30,
            "essay_kind": "comprehension",
            "passage": (
                "Social media has become an important part of modern life. It allows people to communicate quickly, "
                "share information, and stay connected with friends and relatives who may live far away. However, "
                "despite these benefits, social media cannot be considered a complete substitute for direct human interaction.\n\n"
                "Face-to-face communication allows people to understand emotions through expressions, tone of voice, "
                "and body language. A conversation in person can create a sense of trust and closeness that is often "
                "difficult to achieve through messages or comments. Spending time together also gives people opportunities "
                "to listen carefully, share experiences, and offer genuine support.\n\n"
                "Excessive dependence on social media can sometimes make people feel connected while leaving them socially "
                "isolated. Online conversations are often brief and may lack the depth of real-life interaction. People may "
                "also present only the positive parts of their lives online, creating an unrealistic impression of happiness "
                "and success. This can lead to unnecessary comparison and dissatisfaction.\n\n"
                "Social media is therefore best used as a tool to support, rather than replace, human relationships. A message "
                "or video call can help maintain contact with someone who lives far away, but it cannot fully replace meeting, "
                "talking, and spending time with people. Healthy relationships require attention, understanding, and meaningful interaction.\n\n"
                "In a world increasingly influenced by technology, it is important to remember that human beings need more "
                "than digital connections. Using social media wisely while making time for family, friends, and the wider "
                "community can help create a healthier and more balanced life."
            ),
            "question": (
                "Read the following passage and answer the questions that follow (Q.2–10):\n"
                "2. What does social media allow people to do? (2)\n"
                "3. What does face-to-face communication help people understand? (2)\n"
                "4. What can a conversation in person create? (2)\n"
                "5. What can excessive dependence on social media sometimes cause? Why can online conversations lack depth? (3)\n"
                "6. What may people present on social media? What can it lead to? (3)\n"
                "7. How should social media be used according to the passage? (2)\n"
                "8. What do healthy relationships require? (2)\n"
                "9. Find words in the passage which convey similar meanings: (6×2=12)\n"
                "   (i) Too much or too many\n"
                "   (ii) To take the place of somebody or something else\n"
                "   (iii) Something that is real or true\n"
                "   (iv) To affect or change the way someone thinks, behaves or develops\n"
                "   (v) Chances or situations that make it possible to do something\n"
                "   (vi) Alone or apart from other people\n"
                "10. Suggest a suitable title for the above passage. (2)"
            ),
        },
    ],
    "ldc-gad-aviation-nov-2026-paper-i.pdf": [
        {
            "qnum": "B1",
            "page": 13,
            "marks": 20,
            "essay_kind": "essay",
            "question": (
                "Write an essay on any ONE of the following topics:\n"
                "(a) Road and Air Connectivity: Key Drivers of Mizoram’s Development.\n"
                "(b) The Changing Role of Women in Modern Mizo Society.\n"
                "(c) The Challenges of Balancing Infrastructure Development and Environmental Protection.\n"
                "(d) Unity in Diversity: The Strength of India.\n"
                "(e) The Importance of Practical Skills in Modern Education."
            ),
            "passage": None,
        },
        {
            "qnum": "B2",
            "page": 14,
            "marks": 30,
            "essay_kind": "comprehension",
            "passage": (
                "In professions that involve regular interaction with the public, the importance of kindness and empathy "
                "cannot be overstated. Whether one works in a government office, a hospital, a library, a bank or a small "
                "retail shop, dealing with people is an essential part of everyday responsibilities. Over time, however, "
                "routine interactions can become so familiar that one may forget how significant they are to the people on "
                "the receiving end. For an employee who answers enquiries every day, explaining a procedure may seem like "
                "an ordinary task. Yet, for someone visiting an office for the first time, that same interaction may be an "
                "unfamiliar and intimidating experience. The person may be anxious, confused or uncertain about what to do "
                "next. A little patience, a reassuring explanation or a simple gesture of courtesy can therefore make a "
                "considerable difference. What appears to be an ordinary moment in one person’s working day may become a "
                "memorable experience for another.\n\n"
                "Kindness, however, should not be limited to situations in which we expect something in return. The true "
                "measure of one’s character is often reflected in how one treats people who have nothing to offer in exchange. "
                "A person who approaches us may not be influential, wealthy or in a position to benefit us in any way, but that "
                "does not make them any less deserving of respect. Unfortunately, in a world increasingly influenced by personal "
                "interests and the pursuit of convenience, basic courtesy sometimes takes a back seat. We may be polite to those "
                "who hold authority over us while being dismissive towards those whom we consider less important. Such behaviour "
                "reveals a misunderstanding of what respect truly means. Genuine kindness is not a transaction but a conscious "
                "choice to recognise the dignity of another human being, regardless of their social position or circumstances.\n\n"
                "At the same time, we must remember that our interactions with others do not always take place under pleasant "
                "circumstances. We occasionally encounter people who are impatient, unpleasant or unnecessarily rude. It is natural "
                "to feel offended, particularly when we have made an honest effort to help them. Nevertheless, it is worth remembering "
                "that we rarely know what another person may be going through. Someone who speaks harshly may have recently lost a "
                "loved one, received distressing medical news or experienced an equally unpleasant encounter elsewhere. None of these "
                "circumstances justifies disrespectful behaviour, but they may help us understand it. Responding to hostility with "
                "hostility often creates a cycle of resentment, whereas responding with composure can prevent a difficult situation "
                "from becoming worse. Empathy does not require us to approve of unacceptable behaviour; it simply allows us to respond "
                "without losing our own sense of dignity.\n\n"
                "This does not mean that kindness should be mistaken for weakness. There are circumstances in which one must speak "
                "up, establish boundaries and stand firmly against unfair treatment. Being respectful does not mean allowing others "
                "to exploit or mistreat us. However, there is a growing tendency to confuse honesty with bluntness and confidence with "
                "discourtesy. Some people defend their rude remarks by claiming that they are simply being honest or that they do not "
                "care what others think. While honesty is undoubtedly a virtue, it does not give anyone the licence to be insensitive "
                "or insulting. There is a difference between speaking the truth and deliberately hurting someone with one’s words. "
                "Across different cultures and religious traditions, humility, compassion and respect have long been recognised as "
                "important moral values. Ultimately, whether we are public servants attending to citizens or citizens seeking assistance "
                "from public offices, we all have a responsibility to treat one another with consideration. We may not be able to control "
                "how others behave towards us, but we can always choose how we respond. Perhaps the world would be a considerably better "
                "place if we remembered that kindness costs nothing, yet its impact can last a lifetime."
            ),
            "question": (
                "Read the passage given below carefully and answer the questions that follow (Q.2–19):\n"
                "2. Why does the writer believe that an ordinary interaction at a workplace may be a significant experience for a member of the public? (3)\n"
                "3. Explain the statement: “Genuine kindness is not a transaction.” What does it reveal about the nature of true kindness? (3)\n"
                "4. According to the passage, why should we exercise patience and empathy towards people who behave rudely towards us? (3)\n"
                "5. How does the writer distinguish between empathy and accepting unacceptable behaviour? (3)\n"
                "6. Why does the writer caution against confusing honesty with bluntness and confidence with discourtesy? (3)\n"
                "7. What message does the writer convey through the statement, “Kindness costs nothing, yet its impact can last a lifetime”? (3)\n"
                "8. Find a word from the passage which means causing a person to feel frightened or apprehensive. (1)\n"
                "9. Find a word from the passage which is the opposite of arrogance. (1)\n"
                "10. What does the expression “take a back seat” mean as used in the passage? (1)\n"
                "11. Find a word from the passage which means a feeling of bitterness or indignation arising from an unfair situation. (1)\n"
                "12. What is meant by the expression “the licence to be insensitive” in the context of the passage? (1)\n"
                "13. State whether True or False: According to the passage, being empathetic means that one must tolerate every form of disrespectful behaviour. (1)\n"
                "14. Complete: A person who remains calm and self-controlled, particularly in a difficult situation, is said to act with __________. (1)\n"
                "15. Give a synonym for the word “composure” as used in the passage. (1)\n"
                "16. Give an antonym for the word “hostility” as used in the passage. (1)\n"
                "17. Make a meaningful sentence using the word “courtesy”. (1)\n"
                "18. Give an appropriate title for the passage. (1)\n"
                "19. Complete: Honesty does not give anyone the right to be __________ or insulting towards others. (1)"
            ),
        },
    ],
    "ldc-school-education-dec-2026-paper-i.pdf": [
        {
            "qnum": "B1",
            "page": 12,
            "marks": 20,
            "essay_kind": "essay",
            "question": (
                "Write an essay on any one of the topics in about 400 words:\n"
                "(a) Time Management and Productivity\n"
                "OR\n"
                "(b) Discipline and Hard Work versus Smart Work"
            ),
            "passage": None,
        },
        {
            "qnum": "B2",
            "page": 12,
            "marks": 30,
            "essay_kind": "comprehension",
            "passage": (
                "The Silent Crisis of Digital Amnesia and Cognitive Offloading\n\n"
                "In an era dominated by hyper-connectivity and algorithmic curation, human memory is undergoing a quiet, "
                "structural transformation. For millennia, the biological imperative of survival demanded that humans cultivate "
                "internal vaults of knowledge—narratives, navigational routes, medicinal lore, and social histories. Today, "
                "the externalization of memory into digital devices—often termed “cognitive offloading”—has shifted from a "
                "convenient utility to an existential crutch. We no longer memorize phone numbers, directions, or historical "
                "timelines; instead, we index URLs, pin coordinates, and outsource our cognitive labor to silicon chips.\n\n"
                "Neurologically, this shift is far from neutral. Neuroscientists observing brain plasticity note that the "
                "hippocampus—the seahorse-shaped region responsible for consolidating short-term memory into long-term "
                "architecture—operates on a “use-it-or-lose-it” principle. When external search engines replace internal "
                "retrieval practice, the neural pathways associated with deep-effort recall weaken. Psychologists distinguish "
                "between transactive memory—where we remember who knows something (like a spouse or a colleague)—and "
                "Internet-enhanced transactive memory, where the external repository is an omniscient, frictionless search bar. "
                "The danger lies not in using tools, which humans have done since the invention of the stone axe, but in mistaking "
                "the accessibility of information for the possession of knowledge.\n\n"
                "Furthermore, this offloading has profound implications for critical thinking. True comprehension requires what "
                "educators call “cognitive friction”—the mental struggle of connecting disparate facts, weighing contradictions, "
                "and wrestling with ambiguity. When an AI-driven summary or a top search result delivers a neat, pre-packaged "
                "answer in 0.4 seconds, that friction is artificially smoothed away. Readers bypass the messy scaffolding of "
                "inquiry. Consequently, while contemporary society is arguably the most informed in human history, it is "
                "concurrently vulnerable to superficiality, lacking the deep conceptual models required to interrogate nuance, "
                "detect systemic bias, or sustain long-form attention."
            ),
            "question": (
                "Read the passage given below carefully and answer the questions that follow (Q.2–15):\n"
                "2. The phrase “existential crutch” in paragraph 1 implies that: (a) Digital devices are medically necessary for human survival. (b) Dependence on external memory tools has become fundamental to how we function, risking our independent cognitive capability. (c) Humans are physically disabled without a smartphone. (d) Technology acts as a temporary relief for physical injuries. (1)\n"
                "3. According to paragraph 2, the hippocampus operates on a “use-it-or-lose-it” principle, which suggests that: (a) Brain cells permanently die if unused for an hour. (b) Neural pathways for recall weaken when internal retrieval is replaced by external search tools. (c) Digital devices physically damage brain tissue. (d) The hippocampus stops growing after adolescence. (1)\n"
                "4. True or False: Cognitive friction helps students and thinkers by smoothing away the mental struggle of connecting facts. (1)\n"
                "5. Which word in Paragraph 3 is an antonym of “clarity” or “certainty”? (a) Scaffolding (b) Ambiguity (c) Nuance (d) Friction (1)\n"
                "6. The author's primary tone in the passage can best be described as: (a) Celebratory and optimistic (b) Indifferent and analytical (c) Cautiously reflective and concerned (d) Sarcastic and hostile (1)\n"
                "7. Why does the author compare modern digital reliance to the invention of the stone axe? (a) To show that technology is primitive and dangerous. (b) To distinguish between using a tool safely versus mistaking tool accessibility for actual internal mastery/knowledge. (c) To prove that stone axes caused memory loss. (d) To argue that humans should stop using all modern machinery. (1)\n"
                "8. Explain the term “cognitive offloading” in your own words based on the passage. (3)\n"
                "9. Why does the author argue that being the “most informed” society does not necessarily make us wise or deep thinkers? (3)\n"
                "10. What is the function of the hippocampus, and how is it affected by search engines? (3)\n"
                "11. How do human survival needs of the past differ from modern daily habits regarding memory? (3)\n"
                "12. What does the author mean by “the messy scaffolding of inquiry”? (3)\n"
                "13. What is the core difference between traditional transactive memory and Internet-enhanced transactive memory? (3)\n"
                "14. Vocabulary and Contextual Transformation Task (4): (a) Word from Para 1 meaning 'out-sourcing or shifting mental/cognitive work to an external source.' (b) Word from Para 2 meaning 'all-knowing or having infinite knowledge.' (c) Synonym for 'disparate' from Para 3. (d) Word from Para 1 meaning 'an unavoidable obligation or necessity'.\n"
                "15. Complete the sentence: The danger of modern information access, according to the author, lies in mistaking the __________ of information for the __________ of knowledge. (2)"
            ),
        },
    ],
}

TAXONOMY_LABELS = {
    "general-studies": "General Studies",
    "general-knowledge": "General Knowledge",
    "science": "Science",
    "mizo": "Mizo",
    "english": "English",
    "computer-science": "Computer Science",
    "mathematics": "Mathematics",
    "reasoning-and-aptitude": "Reasoning & Aptitude",
}

TOPIC_LABELS = {
    "general-studies/indian-history": "Indian History",
    "general-studies/world-history": "World History",
    "general-studies/indian-polity": "Indian Polity",
    "general-studies/geography": "Geography",
    "general-studies/indian-economy": "Indian Economy",
    "general-studies/environment": "Environment",
    "general-studies/current-affairs": "Current Affairs",
    "general-studies/mizoram": "Mizoram",
    "general-knowledge/static-gk": "Static GK",
    "general-knowledge/art-and-culture": "Art and Culture",
    "general-knowledge/sports": "Sports",
    "science/physics": "Physics",
    "science/chemistry": "Chemistry",
    "science/biology": "Biology",
    "mizo/society-and-culture": "Mizo Society, Culture & Heritage",
    "mizo/literature": "Literature",
    "english/grammar": "Grammar",
    "english/vocabulary": "Vocabulary",
    "english/sentence-correction": "Sentence Correction",
    "english/writing": "Writing",
    "english/comprehension": "Comprehension",
    "computer-science/computer-systems-and-architecture": "Computer Systems and Architecture",
    "computer-science/operating-systems": "Operating Systems",
    "computer-science/office-applications": "Office Applications",
    "computer-science/networking": "Networking",
    "mathematics/arithmetic": "Arithmetic",
    "mathematics/algebra": "Algebra",
    "mathematics/mensuration": "Mensuration",
    "mathematics/geometry": "Geometry",
    "mathematics/trigonometry": "Trigonometry",
    "reasoning-and-aptitude/data-interpretation": "Data Interpretation",
    "reasoning-and-aptitude/verbal-reasoning": "Verbal Reasoning",
    "reasoning-and-aptitude/non-verbal-reasoning": "Non-verbal Reasoning",
    "reasoning-and-aptitude/series": "Series",
    "reasoning-and-aptitude/numerical-ability": "Numerical Ability",
    "reasoning-and-aptitude/decision-making-and-problem-solving": "Decision Making & Problem Solving",
}


def norm_text(s: str) -> str:
    s = s.translate(CYRILLIC_MAP)
    s = re.sub(r"[ \t]+", " ", s)
    return s.strip()


def classify_mcq(paper_number: str, qnum: int, stem: str, opts: list[str], direction: str, has_figure: bool) -> tuple[str, str]:
    """Return (subject_id, topic_id) using exact paper section + high-precision topic rules."""
    txt = f"{direction} {stem} {' '.join(opts)}".lower()

    if paper_number == "Paper-I":
        if qnum <= 50:
            # --- General Knowledge (Q1..50) ---
            # 1. Mizo / Mizoram
            if re.search(
                r"\bmizo\b|\bmizoram\b|\blushai\b|\baizawl\b|\blunglei\b|\bserchhip\b|\bkhawzawl\b|\bchamphai\b|\bkolasib\b|"
                r"\bsaitual\b|\bhnahthial\b|\btlawng\b|\btiau\b|\bchhimtuipui\b|\bpu buanga\b|\bsap upa\b|\blorrain\b|\bsavidge\b|"
                r"\byma\b|\byoung mizo\b|\bpukzing\b|\bkhuangchawi\b|\bpawl kut\b|\bcheraw\b|\bchheih\b|\bzawlbuk\b|\bthangchhuah\b|"
                r"\bvanlung\b|\bbengbung\b|\brawchhem\b|\brokunga\b|\bzosiami\b|\blalremsiami\b|\b371g\b|\bchieftainship\b|\bchief'?s house\b|"
                r"\bmizo district\b|\blakhera\b|\br\.d\. pradhan\b",
                txt,
            ):
                if re.search(r"2025|2026|recently|electoral roll|hpv vaccination|universal healthcare|adopted.*state song|passed away|selected for the arjuna", txt):
                    return ("general-studies", "general-studies/current-affairs")
                return ("mizo", "mizo/society-and-culture")

            # 2. Current Affairs (2025/2026/2027/2030/recently/present)
            if re.search(
                r"\b2025\b|\b2026\b|\b2027\b|\b2030\b|\brecently\b|\bpresent president\b|\bnew chief of army\b|\bworld athlete\b|"
                r"\bnobel\b|\bbrics summit\b|\bvistar\b|\bpralay\b|\bnvidia\b|\bcosmos-mysuru\b|\bcommonwealth games\b|\btask force\b|"
                r"\bnasha mukt\b|\bvb-g ram g\b|\bsanae takaichi\b|\bcockroach janta\b|\bviksit bharat\b|\bpraggnanandhaa\b|"
                r"\bhydrogen-powered train\b|\bscoreboard\b|\bstrait of hormuz\b|\bdurand line\b",
                txt,
            ):
                return ("general-studies", "general-studies/current-affairs")

            # 3. Environment & Ecology
            if re.search(
                r"environment \(protection\)|ecological pyramid|chlorofluorocarbon|cfc|bhopal gas|biodiversity|green gdp|sustainable development",
                txt,
            ):
                if "green gdp" in txt or "sustainable development" in txt:
                    return ("general-studies", "general-studies/indian-economy")
                return ("general-studies", "general-studies/environment")

            # 4. Science (Physics, Chemistry, Biology)
            if re.search(
                r"\bnight blindness\b|\bvitamin\b|\blactic acid\b|\bplant hormone\b|\bstomata\b|\bribosome|\bblood group|\babo system\b|"
                r"\bantibod|\bsaliva\b|\bamylase\b|\benzyme\b|\bliving fossil\b|\bhorseshoe crab\b|\bovary\b|\bfertilisation\b|\bflower\b|"
                r"\bhuman skin\b|\bmuscles\b",
                txt,
            ):
                return ("science", "science/biology")
            if re.search(
                r"\bfermentation\b|\bcarbon dioxide\b|\babundant metal\b|\bsoluble in water\b|\blead sulphate\b|\bantacid\b|\bmagnesium hydroxide\b|"
                r"\bnoble gas\b|\bargon\b|\bheavy water\b|\bnuclear reactor\b",
                txt,
            ):
                return ("science", "science/chemistry")
            if re.search(
                r"\bdispersion of light\b|\bglass prism\b|\bblack gold\b|\bpetroleum\b|\bultrasonic\b|\bacceleration due to gravity\b|"
                r"\bspeed of sound\b|\balternating current\b|\brectifier\b|\bradioactive decay\b|\bgamma rays\b|\bbarometer\b|\batmospheric pressure\b|"
                r"\bmyopia\b|\bconcave lens\b|\bred light\b|\bwavelength\b|\bscatter",
                txt,
            ):
                if "black gold" in txt:
                    return ("general-studies", "general-studies/geography")
                return ("science", "science/physics")

            # 5. Indian Polity & Constitution
            if re.search(
                r"\bconstitution|\barticle\s*\d|\bfundamental rights?\b|\bfundamental dut|\bpresident of india\b|\bspeaker of lok sabha\b|"
                r"\blok sabha\b|\bstate legislative\b|\bgovernor of the state\b|\bfinance commission\b|\bconstituent assembly\b|"
                r"\buniform civil code\b|\bsecular state\b|\bemergenc|\bcitizenship act\b|\bfederal form\b|\bswaran singh\b|"
                r"\bminorities\b|\bratif|\bhigh courts?\b|\bchief minister\b|\bchief justice\b|\bacting president\b|"
                r"\bfast track special courts\b|\bministry\b|\bborder roads organisation\b|\bcensus of india\b|\bright to property\b|"
                r"\bamendment\b|\b42nd\b|\b53rd\b|\bdr\. b\.r\. ambedkar\b|\bpardons\b|\bcongress \(r\)\b",
                txt,
            ):
                return ("general-studies", "general-studies/indian-polity")

            # 6. Indian Economy
            if re.search(
                r"\bplanning commission\b|\beconomic reforms\b|\b1991\b|\blorenz curve\b|\bfive year plan\b|\bharrod|\bmahalanobis\b|"
                r"\bnrega\b|\bmixed farming\b|\brbi\b|\bopen market\b|\bbalance of trade\b|\bbalance of payments\b|\bclosed economy\b|"
                r"\bgdp\b|\bsez\b|\bspecial economic zone\b|\bfiat money\b|\bmsp\b|\bminimum support price\b|\byellow revolution\b|"
                r"\bm1 consists\b|\bstanding deposit facility\b|\bnationalised in 1969\b|\bdemographic dividend\b|\bayushman bharat\b|"
                r"\bposhan abhiyaan\b|\bper capita income\b|\bservices\b.*gdp|\btransfer payments\b",
                txt,
            ):
                if "mixed farming" in txt:
                    return ("general-studies", "general-studies/geography")
                return ("general-studies", "general-studies/indian-economy")

            # 7. Geography
            if re.search(
                r"\btropic of cancer\b|\boil well\b|\bdigboi\b|\bscheduled tribes\b|\bboundary with myanmar\b|\bgodavari\b|\bpeninsular river\b|"
                r"\bregur\b|\bblack soil\b|\bagricultural products\b|\bjute\b|\bhorse latitudes\b|\bisohyet\b|\bequal rainfall\b|"
                r"\btime zones\b|\bsedimentary rock\b|\bfossils\b|\bindus river\b|\bteesta\b|\btropical cyclone\b|\bnh 27\b|\bhighway corridor\b|"
                r"\bairport\b|\bdetroit of india\b|\bjamnagar\b|\bpetroleum refining\b|\bmountain range\b|\bandes\b|\bfreshwater lake\b|"
                r"\blake superior\b|\bmidnight sun\b|\bvolcanoes\b|\bnanda devi\b|\bbarak river\b|\bkanyakumari\b|\bsouthernmost\b",
                txt,
            ):
                return ("general-studies", "general-studies/geography")

            # 8. Indian History
            if re.search(
                r"\bsatyagraha\b|\browlatt\b|\bgandhi|\bprincely states\b|\bhyderabad\b|\bindian unrest\b|\btilak\b|\bashoka\b|\bkalinga\b|"
                r"\brevolt of 1857\b|\bcanning\b|\balexander\b|\bmagadha\b|\bdhanananda\b|\bpeacock throne\b|\bshah jahan\b|"
                r"\btodar mal\b|\bzabt\b|\bdirect-action day\b|\bprovincial autonomy\b|\b1935\b|\bnational flag\b|\bdayanand\b|"
                r"\bahmedabad strike\b|\bjallianwala\b|\bchelmsford\b|\bhydaspes\b|\bindraprastha\b|\bjizya\b|\bakbar\b|"
                r"\bgol gumbaz\b|\bsher shah\b|\brupiya\b|\bamir khusrau\b|\bsafety valve\b|\bpingali venkayya\b|\bmuhammad bin tughlaq\b|"
                r"\bpanipat\b|\bibrahim lodi\b|\ba\.o\. hume\b|\bswaraj\b|\bswadeshi\b|\bpartition of bengal\b|\bchamparan\b|\battlee\b",
                txt,
            ):
                return ("general-studies", "general-studies/indian-history")

            # 9. Static GK / Organisations / Days / Space
            if re.search(r"\bblood donor day\b|\bopec\b|\bbimstec\b|\brakesh sharma\b|\bspace\b", txt):
                return ("general-knowledge", "general-knowledge/static-gk")

            return ("general-knowledge", "general-knowledge/static-gk")

        else:
            # --- General English (Q51..75) ---
            if re.search(
                r"\bsynonym\b|\bantonym\b|\bidioms?\b|\bmetaphor\b|\bspelt\b|\bspelling\b|\bclosest in meaning\b|\bopposite in meaning\b|"
                r"\breplaces the underlined\b|\bmeaning of the phrase\b|\bwhat does the phrase\b|\brenounces the world\b|\bascetic\b|"
                r"\bdeer caught in\b|\blucid\b|\bprudent\b|\btransparent\b|\bpostpone\b|\bmidnight oil\b|\bblessing in disguise\b|"
                r"\bblue moon\b|\bspill the beans\b|\bthick and thin\b|\bunder wraps\b|\bcall it a day\b|\beleventh hour\b|\bnip something\b",
                txt,
            ):
                return ("english", "english/vocabulary")
            if re.search(r"grammatically correct|contains a grammatical error|contains an error|pick the segment|correct sentence\.", txt):
                return ("english", "english/sentence-correction")
            return ("english", "english/grammar")

    else:
        # Paper-II
        if qnum <= 50:
            # --- Computer Knowledge (Q1..50) ---
            if re.search(
                r"\bwindows\b|\boperating system\b|\btaskbar\b|\brecycle bin\b|\bstart menu\b|\bshortcut\b|\balt \+ tab\b|\bfile management\b|"
                r"\bfolder tree\b|\bcontrol panel\b|\bfile explorer\b|\bchkdsk\b|\bmultitasking\b|\bprocess scheduling\b|\btitle bar\b|"
                r"\brename a file\b|\bfile names? is invalid\b|\brun\b.*command|\bwindows security\b|\bpre-installed program\b|\bwindows accessor",
                txt,
            ):
                return ("computer-science", "computer-science/operating-systems")
            if re.search(
                r"\bms[\s-]?word\b|\bmicrosoft word\b|\bword processing\b|\bexcel\b|\bspreadsheet\b|\bworksheet\b|\bcell\b|\bformula\b|"
                r"\bpowerpoint\b|\bslide\b|\bribbon\b|\bmail merge\b|\bautocorrect\b|\bthesaurus\b|\bwordart\b|\bformat painter\b|"
                r"\bpage layout\b|\btext wrapping\b|\bgoal seek\b|\bwhat-if\b|\bdata table\b|\bchart\b|\bpie chart\b|\banimation\b|"
                r"\bfind and replace\b|\bbullets\b|\bnumbering\b|\bheader\b|\bfooter\b|\bsuperscript\b|\bsubscript\b|\bpage break\b|"
                r"\bfreeze panes\b|\bmedian\(\)|\bcount\(\)|\bmax\(\)|\bif\(\)|\bprint titles\b|\bhandouts\b|\bnotes page\b|\boutline view\b|"
                r"\btheme\b|\balignment\b|\bcenter-align\b|\bdocument formatting\b|\bspell|\bf7\b|\bf5\b|\bf2\b.*excel|\bctrl \+ [enhrp]\b|"
                r"\bword count\b|\bborders and shading\b|\binsert symbol\b|\btable styles\b|\bautofit\b|\bscenario manager\b|\bgrouping objects\b|"
                r"\bungrouping\b|\bvertical arrangement of cells\b|\bstatus bar\b|\bordered list\b|\bfont size\b",
                txt,
            ):
                return ("computer-science", "computer-science/office-applications")
            if re.search(
                r"\binternet\b|\bisp\b|\bsmtp\b|\bftp\b|\bbcc\b|\be-?mail\b|\bcloud storage\b|\bcyber\s?crime\b|\bphishing\b|"
                r"\bnetiquette\b|\bwww\b|\bworld wide web\b|\bhttps\b|\bpop3\b|\bimap\b|\baddress book\b|\bicann\b|\bdns\b|"
                r"\be-commerce\b|\bweb crawler\b|\bsearch engine\b|\bclient-server\b|\bwebsite\b|\bcern\b|\bencrypting an email\b|\bemail signature\b",
                txt,
            ):
                return ("computer-science", "computer-science/networking")
            return ("computer-science", "computer-science/computer-systems-and-architecture")

        elif qnum <= 75:
            # --- Simple Arithmetic (Q51..75) ---
            if has_figure or re.search(r"pie chart|bar graph|line graph|study the table|refer to chart|refer to table|following table shows", txt):
                return ("reasoning-and-aptitude", "reasoning-and-aptitude/data-interpretation")
            if re.search(r"angle of depression|angle of elevation|shadow on the ground|height of this cliff", txt):
                return ("mathematics", "mathematics/trigonometry")
            if re.search(r"cylinder|equilateral triangle|volume of the sphere|surface area|area of a rectangle|area of a right-angled|parallelogram|cuboid|perimeter of a square", txt):
                return ("mathematics", "mathematics/mensuration")
            if re.search(r"polygon has|diagonals|fourth angle of a quadrilateral", txt):
                return ("mathematics", "mathematics/geometry")
            if re.search(r"\bx\s*=\s*\(√5|\b\(27\)²\s*−\s*x²|3x / \(1 \+|simplify the expression: \(√3", txt):
                return ("mathematics", "mathematics/algebra")
            return ("mathematics", "mathematics/arithmetic")

        else:
            # --- General Intelligence & Reasoning (Q76..100) ---
            if has_figure or re.search(r"mirror image|venn|diagram best represents|unfolded form|transparent sheet|how many triangles|positions of a dice|figure that will come next|replace the question mark in the figure", txt):
                return ("reasoning-and-aptitude", "reasoning-and-aptitude/non-verbal-reasoning")
            if re.search(r"policy prohibiting|office resources for personal projects", txt):
                return ("reasoning-and-aptitude", "reasoning-and-aptitude/decision-making-and-problem-solving")
            if re.search(r"missing number|number series|letter series|question-?mark|comes next in the following series|digit series|odd one out:\s*27|odd one out\.\s*246|complete the following table|missing character", txt):
                return ("reasoning-and-aptitude", "reasoning-and-aptitude/series")
            if re.search(r"perimeter of a square", txt):
                return ("mathematics", "mathematics/mensuration")
            if re.search(r"angle between the hour hand|means ‘|stands for division|of a number is 72|three-digit numbers|divisible by 3|age of hruaia|play neither game", txt):
                return ("reasoning-and-aptitude", "reasoning-and-aptitude/numerical-ability")
            return ("reasoning-and-aptitude", "reasoning-and-aptitude/verbal-reasoning")


def crop_all_figures(fig_dir: Path) -> dict[tuple[str, int], str]:
    fig_dir.mkdir(parents=True, exist_ok=True)
    mapping: dict[tuple[str, int], str] = {}
    by_pdf: dict[str, list] = {}
    for entry in FIGURE_CROPS:
        by_pdf.setdefault(entry[0], []).append(entry)
    for fname, entries in by_pdf.items():
        doc = pymupdf.open(BASE / fname)
        for _fn, pno, rect, qnums in entries:
            page = doc[pno - 1]
            pix = page.get_pixmap(matrix=pymupdf.Matrix(2.5, 2.5), clip=pymupdf.Rect(*rect))
            png_bytes = pix.tobytes("png")
            sha = hashlib.sha256(png_bytes).hexdigest()
            (fig_dir / f"{sha}.png").write_bytes(png_bytes)
            fig_ref = f"images/crops/{sha}.png"
            for qn in qnums:
                mapping[(fname, qn)] = fig_ref
        doc.close()
    return mapping


def extract_native_lines(pdf_path: Path):
    doc = pymupdf.open(pdf_path)
    out = []
    for pno, page in enumerate(doc, 1):
        d = page.get_text("dict")
        raw_lines = []
        for b in d["blocks"]:
            if b.get("type") != 0:
                continue
            for l in b.get("lines", []):
                y = round(l["bbox"][1], 1)
                x = round(l["bbox"][0], 1)
                spans = []
                for s in l.get("spans", []):
                    txt = s["text"]
                    if not txt:
                        continue
                    is_bold = bool(s["flags"] & 16) or ("Bold" in s["font"])
                    spans.append((s["bbox"][0], txt, is_bold))
                if spans:
                    raw_lines.append((y, x, spans))
        raw_lines.sort(key=lambda r: (r[0], r[1]))
        merged = []
        for y, x, spans in raw_lines:
            if merged and abs(y - merged[-1][0]) <= 3.0:
                merged[-1][1].extend(spans)
            else:
                merged.append([y, list(spans)])
        for y, spans in merged:
            spans.sort(key=lambda s: s[0])
            text = "".join(s[1] for s in spans)
            clean = re.sub(r"\(\s+\)\s*$", "", text).strip()
            if not clean or re.match(r"^-\s*\d+\s*-$", clean):
                continue
            non_box = re.sub(r"\(\s+\)\s*$", "", text)
            bold_chars = sum(len(re.sub(r"\s+", "", s[1])) for s in spans if s[2] and s[1].strip() not in ("(", ")"))
            tot_chars = len(re.sub(r"\s+", "", non_box))
            is_bold_line = tot_chars > 0 and bold_chars / tot_chars >= 0.6
            out.append({"page": pno, "y": y, "text": clean, "bold": is_bold_line})
    doc.close()
    return out


def parse_native(pdf_path: Path, has_part_b: bool):
    lines = extract_native_lines(pdf_path)
    start_idx = 0
    for i, ln in enumerate(lines):
        if re.match(r"^(GENERAL KNOWLEDGE|COMPUTER KNOWLEDGE)\b", ln["text"], re.I):
            start_idx = i + 1
            break
    end_idx = len(lines)
    if has_part_b:
        for i in range(start_idx, len(lines)):
            if re.match(r"^PART\s*[-–]?\s*B\b", lines[i]["text"], re.I):
                end_idx = i
                break
    mcq_lines = lines[start_idx:end_idx]

    directions: dict[int, str] = {}
    questions = []
    cur_q = None
    cur_opt = None
    i = 0
    expected_q = 1
    while i < len(mcq_lines):
        ln = mcq_lines[i]
        t = ln["text"]
        if re.match(r"^(GENERAL ENGLISH|SIMPLE ARITHMETIC|GENERAL INTELLIGENCE|COMPUTER KNOWLEDGE|GENERAL KNOWLEDGE)\s*\(", t, re.I):
            cur_opt = None
            i += 1
            continue
        if re.match(r"^[\*\s]+$", t):
            cur_opt = None
            i += 1
            continue
        dm = re.match(r"^Directions?\s*\(\s*Question\s*Nos?\.?\s*(\d+)(?:\s*(?:[-–]|to)\s*(\d+))?\s*\)\s*:?\s*(.*)$", t, re.I)
        if dm:
            cur_opt = None
            lo = int(dm.group(1))
            hi = int(dm.group(2)) if dm.group(2) else lo
            d_parts = [dm.group(3).strip()] if dm.group(3).strip() else []
            i += 1
            while i < len(mcq_lines):
                nt = mcq_lines[i]["text"]
                if re.match(rf"^{lo}\.\s*", nt) or re.match(r"^(GENERAL |SIMPLE |PART\s)", nt, re.I):
                    break
                d_parts.append(nt)
                i += 1
            d_text = norm_text(" ".join(p for p in d_parts if p))
            for qn in range(lo, hi + 1):
                directions[qn] = d_text
            continue
        qm = re.match(r"^(\d{1,3})\.\s*(.*)$", t)
        if qm and int(qm.group(1)) == expected_q:
            if cur_q:
                questions.append(cur_q)
            cur_q = {
                "qnum": expected_q,
                "page": ln["page"],
                "stem_parts": [qm.group(2).strip()] if qm.group(2).strip() else [],
                "options": {},
                "opt_bold": {},
                "direction": directions.get(expected_q, ""),
            }
            cur_opt = None
            expected_q += 1
            i += 1
            continue
        om = re.match(r"^\(([a-d])\)\s*(.*)$", t)
        if om and cur_q is not None:
            letter = om.group(1)
            cur_opt = letter
            cur_q["options"][letter] = om.group(2).strip()
            cur_q["opt_bold"][letter] = ln["bold"]
            i += 1
            continue
        if cur_q is not None:
            if cur_opt is not None:
                cur_q["options"][cur_opt] = (cur_q["options"][cur_opt] + " " + t).strip()
                if ln["bold"]:
                    cur_q["opt_bold"][cur_opt] = True
            else:
                cur_q["stem_parts"].append(t)
        i += 1
    if cur_q:
        questions.append(cur_q)

    clean_qs = []
    for q in questions:
        stem = norm_text("\n".join(q["stem_parts"]))
        opts = [norm_text(q["options"].get(k, "")) for k in ("a", "b", "c", "d")]
        bolds = [k for k in ("a", "b", "c", "d") if q["opt_bold"].get(k)]
        ans = bolds[0] if len(bolds) == 1 else None
        clean_qs.append({
            "qnum": q["qnum"],
            "page": q["page"],
            "question": stem,
            "options": opts,
            "answer": ans,
            "direction": q["direction"],
        })
    return clean_qs


def parse_scan(pdf_path: Path, color: str, has_part_b: bool):
    doc = pymupdf.open(pdf_path)
    tick_answers_seq = []
    clean_lines = []
    part_b_page = None
    for pno, page in enumerate(doc, 1):
        d = page.get_text("dict")
        raw = []
        for b in d["blocks"]:
            if b.get("type") != 0:
                continue
            for l in b.get("lines", []):
                dx, dy = l.get("dir", (1.0, 0.0))
                if abs(dy) > 0.2:
                    continue
                spans = sorted(l.get("spans", []), key=lambda s: s["bbox"][0])
                kept = []
                for s in spans:
                    st = s["text"].strip()
                    if not st:
                        continue
                    if s["bbox"][0] > 270 and re.fullmatch(r"[\(\)\[\]\{\}ΠO☐\s.,/\\√✓v]+", st):
                        continue
                    kept.append(s["text"])
                txt = norm_text(" ".join(kept))
                txt = re.sub(r"\s+(?:\(\s*\)|\(\s*[CDOΠΟd]?\s*\)|[CDOΠΟ☐]\s*\)|\)\)+|\(\s*|\)\s*)+$", "", txt).strip()
                if not txt or re.match(r"^-\s*\d+\s*-$", txt):
                    continue
                if re.match(r"^PART\s*[-–]?\s*B\b", txt, re.I) and part_b_page is None:
                    part_b_page = pno
                raw.append((round(l["bbox"][1], 1), round(l["bbox"][0], 1), txt))
        raw.sort()
        merged = []
        for y, x, txt in raw:
            if merged and abs(y - merged[-1][0]) <= 5.0:
                merged[-1][1].append((x, txt))
            else:
                merged.append([y, [(x, txt)]])
        for y, parts in merged:
            parts.sort()
            line = " ".join(t for _, t in parts).strip()
            clean_lines.append({"page": pno, "y": y, "text": line})

        if pno >= 2 and (part_b_page is None or pno < part_b_page):
            pix = page.get_pixmap(matrix=pymupdf.Matrix(2, 2))
            img = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
            w, h = img.size
            px = img.load()
            row_hits = [0] * h
            for y in range(h):
                cnt = 0
                for x in range(int(w * 0.25), int(w * 0.92), 2):
                    r, g, b = px[x, y]
                    if color == "red":
                        if r > 120 and r - g > 45 and r - b > 45:
                            cnt += 1
                    else:
                        if g > 95 and g - r > 22 and g - b > 15:
                            cnt += 1
                row_hits[y] = cnt
            clusters = []
            in_c, cs, csum = False, 0, 0
            for y in range(h):
                if row_hits[y] >= 2:
                    if not in_c:
                        in_c, cs, csum = True, y, row_hits[y]
                    else:
                        csum += row_hits[y]
                else:
                    if in_c:
                        if csum >= 8:
                            clusters.append(((cs + y - 1) / 4.0, csum))
                        in_c = False
            merged_t = []
            for yc, cs in clusters:
                if merged_t and abs(yc - merged_t[-1][0]) < 12:
                    w1, w2 = merged_t[-1][1], cs
                    merged_t[-1] = ((merged_t[-1][0] * w1 + yc * w2) / (w1 + w2), w1 + w2)
                else:
                    merged_t.append((yc, cs))
            words = page.get_text("words")
            opts = [
                (m.group(1), (y0 + y1) / 2.0)
                for x0, y0, x1, y1, wtxt, *_ in words
                if x0 < 200 and (m := re.match(r"^\(([a-d])\)$", wtxt.strip()))
            ]
            opts.sort(key=lambda t: t[1])
            for ty, _ in merged_t:
                best = min(opts, key=lambda o: abs(o[1] - ty))
                tick_answers_seq.append(best[0])
    doc.close()

    start_idx = 0
    for i, ln in enumerate(clean_lines):
        if re.match(r"^(GENERAL KNOWLEDGE|COMPUTER KNOWLEDGE)\b", ln["text"], re.I):
            start_idx = i + 1
            break
    end_idx = len(clean_lines)
    if has_part_b:
        for i in range(start_idx, len(clean_lines)):
            if re.match(r"^PART\s*[-–]?\s*B\b", clean_lines[i]["text"], re.I):
                end_idx = i
                break
    mcq_lines = clean_lines[start_idx:end_idx]

    directions: dict[int, str] = {}
    questions = []
    cur_q = None
    cur_opt = None
    i = 0
    expected_q = 1
    while i < len(mcq_lines):
        ln = mcq_lines[i]
        t = ln["text"]
        if re.match(r"^(GENERAL ENGLISH|SIMPLE ARITHMETIC|GENERAL INTELLIGENCE|COMPUTER KNOWLEDGE|GENERAL KNOWLEDGE)\s*\(", t, re.I):
            cur_opt = None
            i += 1
            continue
        if re.match(r"^[\*\s]+$", t):
            cur_opt = None
            i += 1
            continue
        dm = re.match(r"^Directions?\s*\(\s*Question\s*Nos?\.?\s*(\d+)\s*(?:[-–]|to)\s*(\d+)\s*\)\s*:?\s*(.*)$", t, re.I)
        if dm:
            cur_opt = None
            lo, hi = int(dm.group(1)), int(dm.group(2))
            d_parts = [dm.group(3).strip()] if dm.group(3).strip() else []
            i += 1
            while i < len(mcq_lines):
                nt = mcq_lines[i]["text"]
                if re.match(rf"^{lo}\.\s*", nt):
                    break
                d_parts.append(nt)
                i += 1
            d_text = norm_text("\n".join(p for p in d_parts if p))
            for qn in range(lo, hi + 1):
                directions[qn] = d_text
            continue
        qm = re.match(r"^(\d{1,3})\.\s*(.*)$", t)
        if qm and int(qm.group(1)) == expected_q:
            if cur_q:
                questions.append(cur_q)
            cur_q = {
                "qnum": expected_q,
                "page": ln["page"],
                "stem_parts": [qm.group(2).strip()] if qm.group(2).strip() else [],
                "options": {},
                "direction": directions.get(expected_q, ""),
            }
            cur_opt = None
            expected_q += 1
            i += 1
            continue
        om = re.match(r"^\(([a-d])\)\s*(.*)$", t)
        if om and cur_q is not None:
            letter = om.group(1)
            cur_opt = letter
            cur_q["options"][letter] = om.group(2).strip()
            i += 1
            continue
        if cur_q is not None:
            if cur_opt is not None:
                cur_q["options"][cur_opt] = (cur_q["options"][cur_opt] + " " + t).strip()
            else:
                cur_q["stem_parts"].append(t)
        i += 1
    if cur_q:
        questions.append(cur_q)

    clean_qs = []
    for idx, q in enumerate(questions):
        ans = tick_answers_seq[idx] if idx < len(tick_answers_seq) else None
        clean_qs.append({
            "qnum": q["qnum"],
            "page": q["page"],
            "question": norm_text("\n".join(q["stem_parts"])),
            "options": [norm_text(q["options"].get(k, "")) for k in ("a", "b", "c", "d")],
            "answer": ans,
            "direction": q["direction"],
        })
    return clean_qs


def sql_str(s: str | None) -> str:
    if s is None:
        return "NULL"
    return "'" + s.replace("'", "''") + "'"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out-sql", default="/tmp/ldc_2026_dept_import.sql")
    ap.add_argument("--fig-dir", default="/tmp/ldc_2026_figures")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    fig_map = crop_all_figures(Path(args.fig_dir))
    sql: list[str] = ["BEGIN;"]

    topic_counts: dict[str, int] = {}
    total_mcqs = 0
    total_desc = 0
    errors: list[str] = []

    for spec in PAPERS:
        fname = spec["file"]
        pdf_path = BASE / fname
        doc = pymupdf.open(pdf_path)
        page_count = len(doc)
        doc.close()
        pdf_bytes = pdf_path.stat().st_size

        if spec["mode"] == "native":
            qs = parse_native(pdf_path, spec["has_part_b"])
        else:
            col = "red" if spec["mode"] == "scan_red" else "green"
            qs = parse_scan(pdf_path, col, spec["has_part_b"])

        # Apply hand-verified patches & clean trailing tick-box OCR junk
        for q in qs:
            p = PATCHES.get((fname, q["qnum"]))
            if p:
                q.update(p)
            q["question"] = norm_text(q["question"])
            q["options"] = [norm_text(o) for o in q["options"]]
            q["direction"] = norm_text(q["direction"]) if q["direction"] else ""
            q["figure_image"] = fig_map.get((fname, q["qnum"]))
            if not q["question"] or not all(q["options"]) or q["answer"] not in LETTER_TO_IDX:
                errors.append(f"{fname} Q{q['qnum']}: invalid ({q['answer']}, stem={bool(q['question'])}, opts={q['options']})")

        if len(qs) != spec["expected_mcqs"]:
            errors.append(f"{fname}: expected {spec['expected_mcqs']} MCQs, got {len(qs)}")

        paper_id = f"intake/ldc_2026_dept/{fname}"
        pdf_url = f"/papers/source/{paper_id}"

        sql.append(
            f"INSERT INTO papers(id, exam_type, exam_name, paper_number, paper_subject, year, month, kind, "
            f"pdf_path, pdf_url, page_count, pdf_bytes, exam_scope_id) VALUES ("
            f"{sql_str(paper_id)}, 'Direct_NG', {sql_str(spec['exam_name'])}, {sql_str(spec['paper_number'])}, "
            f"{sql_str(spec['paper_subject'])}, {spec['year']}, {sql_str(spec['month'])}, 'mcq', "
            f"{sql_str(paper_id)}, {sql_str(pdf_url)}, {page_count}, {pdf_bytes}, 'mizoram-recruitment') "
            f"ON CONFLICT (id) DO UPDATE SET pdf_url=EXCLUDED.pdf_url, page_count=EXCLUDED.page_count, pdf_bytes=EXCLUDED.pdf_bytes;"
        )
        sql.append(
            f"INSERT INTO collection_papers(collection_id, version, paper_id, as_mock, display_title, "
            f"allow_browse, allow_practice, duration_minutes, marks_correct, marks_wrong, rule_source) VALUES ("
            f"'ldc', 2, {sql_str(paper_id)}, true, {sql_str(spec['display_title'])}, true, true, "
            f"180, 2, 0.6667, 'official-notice') "
            f"ON CONFLICT (collection_id, version, paper_id) DO UPDATE SET "
            f"display_title=EXCLUDED.display_title, allow_browse=true, allow_practice=true, as_mock=true, "
            f"duration_minutes=180, marks_correct=2, marks_wrong=0.6667, rule_source='official-notice';"
        )

        for q in qs:
            qn = q["qnum"]
            ans_idx = LETTER_TO_IDX[q["answer"]]
            ans_text = q["options"][ans_idx]
            has_fig = bool(q["figure_image"])
            subj_id, topic_id = classify_mcq(spec["paper_number"], qn, q["question"], q["options"], q["direction"], has_fig)
            subj_label = TAXONOMY_LABELS[subj_id]
            topic_label = TOPIC_LABELS[topic_id]
            topic_counts[topic_id] = topic_counts.get(topic_id, 0) + 1
            total_mcqs += 1

            # Include figure hash in canonical signature when figure is present so visual Qs don't collide
            sig_base = q["question"].lower() + "|" + "|".join(o.lower() for o in q["options"])
            if has_fig:
                sig_base += "|" + q["figure_image"]
            cq_id = f"cq_{hashlib.sha256(sig_base.encode()).hexdigest()[:16]}"
            app_id = f"app_ldc26_{hashlib.sha256(f'{paper_id}#{qn}'.encode()).hexdigest()[:16]}"
            opts_json = json.dumps(q["options"], ensure_ascii=False)
            direction = q["direction"] or None

            sql.append(
                f"INSERT INTO canonical_questions(id, type, question, options, answer_text, answer_source, "
                f"direction, subject, first_year, last_year, status) VALUES ("
                f"{sql_str(cq_id)}, 'mcq', {sql_str(q['question'])}, {sql_str(opts_json)}::jsonb, "
                f"{sql_str(ans_text)}, 'key', {sql_str(direction)}, {sql_str(subj_label)}, "
                f"{spec['year']}, {spec['year']}, 'live') "
                f"ON CONFLICT (id) DO NOTHING;"
            )
            sql.append(
                f"INSERT INTO appearances(id, paper_id, canonical_id, qnum, qnum_seq, page, type, question, options, "
                f"answer_index, answer_source, direction, subject, marks, figure_image, has_diagram, is_primary) VALUES ("
                f"{sql_str(app_id)}, {sql_str(paper_id)}, {sql_str(cq_id)}, {sql_str(str(qn))}, {qn}, {q['page']}, "
                f"'mcq', {sql_str(q['question'])}, {sql_str(opts_json)}::jsonb, {ans_idx}, 'key', "
                f"{sql_str(direction)}, {sql_str(subj_label)}, 2, {sql_str(q['figure_image'])}, "
                f"{'true' if has_fig else 'false'}, true) "
                f"ON CONFLICT (id) DO UPDATE SET page=EXCLUDED.page, qnum_seq=EXCLUDED.qnum_seq, "
                f"question=EXCLUDED.question, options=EXCLUDED.options, answer_index=EXCLUDED.answer_index, "
                f"direction=EXCLUDED.direction, figure_image=EXCLUDED.figure_image, has_diagram=EXCLUDED.has_diagram;"
            )
            sql.append(
                f"INSERT INTO question_classifications(question_id, subject_id, subject_label, topic_id, topic_label, "
                f"taxonomy_version, source, review_status, is_primary) VALUES ("
                f"{sql_str(cq_id)}, {sql_str(subj_id)}, {sql_str(subj_label)}, {sql_str(topic_id)}, {sql_str(topic_label)}, "
                f"'2.2', 'manual', 'approved', true) "
                f"ON CONFLICT DO NOTHING;"
            )

        # Part-B Conventional Type (Essay + Comprehension)
        for pb in PART_B_ITEMS.get(fname, []):
            total_desc += 1
            topic_id = "english/writing" if pb["essay_kind"] == "essay" else "english/comprehension"
            topic_label = TOPIC_LABELS[topic_id]
            topic_counts[topic_id] = topic_counts.get(topic_id, 0) + 1
            sig_base = f"desc|{paper_id}|{pb['qnum']}|{pb['question'][:120]}"
            cq_id = f"cq_{hashlib.sha256(sig_base.encode()).hexdigest()[:16]}"
            app_id = f"app_ldc26_{hashlib.sha256(f'{paper_id}#{pb['qnum']}'.encode()).hexdigest()[:16]}"
            qseq = 76 if pb["qnum"] == "B1" else 77
            sql.append(
                f"INSERT INTO canonical_questions(id, type, question, passage, answer_source, subject, "
                f"first_year, last_year, status) VALUES ("
                f"{sql_str(cq_id)}, 'descriptive', {sql_str(pb['question'])}, {sql_str(pb['passage'])}, "
                f"'none', 'English', {spec['year']}, {spec['year']}, 'live') ON CONFLICT (id) DO NOTHING;"
            )
            sql.append(
                f"INSERT INTO appearances(id, paper_id, canonical_id, qnum, qnum_seq, page, type, question, passage, "
                f"marks, essay_kind, answer_source, subject, is_primary) VALUES ("
                f"{sql_str(app_id)}, {sql_str(paper_id)}, {sql_str(cq_id)}, {sql_str(pb['qnum'])}, {qseq}, {pb['page']}, "
                f"'descriptive', {sql_str(pb['question'])}, {sql_str(pb['passage'])}, {pb['marks']}, "
                f"{sql_str(pb['essay_kind'])}, 'none', 'English', true) ON CONFLICT (id) DO NOTHING;"
            )
            sql.append(
                f"INSERT INTO question_classifications(question_id, subject_id, subject_label, topic_id, topic_label, "
                f"taxonomy_version, source, review_status, is_primary) VALUES ("
                f"{sql_str(cq_id)}, 'english', 'English', {sql_str(topic_id)}, {sql_str(topic_label)}, "
                f"'2.2', 'manual', 'approved', true) ON CONFLICT DO NOTHING;"
            )

        print(f"{spec['display_title']:58s} | mcqs={len(qs):3d} | desc={len(PART_B_ITEMS.get(fname, []))} | pages={page_count}")

    sql.append("COMMIT;")
    print(f"\nTOTAL: {len(PAPERS)} papers | {total_mcqs} MCQs (100% keyed) | {total_desc} descriptive | {len(set(fig_map.values()))} figures")
    print("\nTopic distribution:")
    for tid, cnt in sorted(topic_counts.items(), key=lambda x: (-x[1], x[0])):
        print(f"  {tid:56s} : {cnt:3d}")

    if errors:
        print(f"\nERRORS ({len(errors)}):")
        for e in errors:
            print("  !", e)
        raise SystemExit(1)

    if not args.dry_run:
        Path(args.out_sql).write_text("\n".join(sql) + "\n")
        print(f"\nWrote SQL to {args.out_sql} ({len(sql)} statements)")


if __name__ == "__main__":
    main()
