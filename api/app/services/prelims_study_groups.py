"""Prelims navigation projections; never persisted as question taxonomy."""
from .learning_taxonomy import topic_expression


def group_expression(alias='x', aptitude=False):
    topic = topic_expression(alias)
    subject = f'{alias}.subject_id'
    names = {
        'indian-history': 'History', 'world-history': 'History',
        'art-and-culture': 'History', 'geography': 'Geography',
        'indian-polity': 'Polity & governance', 'indian-economy': 'Economy',
        'environment': 'Environment', 'current-affairs': 'Current affairs',
        'mizoram': 'Mizo', 'science': 'Science', 'science-in-the-news': 'Science',
        'sports': 'Sports', 'static-gk': 'General knowledge',
    }
    gk = 'CASE ' + ' '.join(
        f"WHEN {topic}='gk-gs:{key}' THEN '{value}'" for key, value in names.items()
    ) + " ELSE 'General knowledge' END"
    if aptitude:
        cases = [
            (f"{subject}='english'", f"CASE WHEN {topic}='english/comprehension' THEN 'Comprehension' ELSE 'English usage & vocabulary' END"),
            (f"{subject} IN ('mathematics','statistics')", "'Numeracy & data interpretation'"),
            (f"{subject}='reasoning-and-aptitude'", f"CASE WHEN {topic}='reasoning-and-aptitude/data-interpretation' THEN 'Numeracy & data interpretation' WHEN {topic} IN ('reasoning-and-aptitude/interpersonal-and-communication','reasoning-and-aptitude/decision-making-and-problem-solving') THEN 'Communication & decision-making' WHEN {topic} IN ('reasoning-and-aptitude/series','reasoning-and-aptitude/numerical-ability') THEN 'General mental ability' ELSE 'Logical & analytical reasoning' END"),
            (f"{subject} IN ('psychology','commerce','education')", "'Communication & decision-making'"),
            (f"{subject} IN ('science','public-health','computer-science')", "'Science'"),
            (f"{subject}='financial-rules-and-accounts'", "'Governance & administration'"),
            (f"{subject}='civil-engineering'", "'Applied science'"),
        ]
    else:
        cases = [
            (f"{subject} IN ('science','dental','medicine','public-health','agriculture','animal-husbandry','computer-science')", "'Science'"),
            (f"{subject}='education'", "'Polity & governance'"),
            (f"{topic}='civil-engineering/environmental-engineering'", "'Environment'"),
            (f"{subject} IN ('mathematics','statistics')", "'Numeracy & data interpretation'"),
        ]
    cases.insert(0, (f"{subject} IN ('general-knowledge','general-studies')", gk))
    cases.insert(0, (f"{subject}='mizo'", "'Mizo'"))
    expression = 'CASE ' + ' '.join(f'WHEN {condition} THEN {value}' for condition, value in cases) + f' ELSE {alias}.subject_label END'
    return expression
