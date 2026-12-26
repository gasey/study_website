"""Approved source registry. No request may supply an arbitrary download URL."""
SOURCES = {
 'world-bank': {'id':'world-bank','title':'World Bank · World Development Indicators','url':'https://data.worldbank.org','docs':'https://datahelpdesk.worldbank.org/knowledgebase/articles/889392','method':'Scheduled API','cadence':'Daily checks; publisher release dates vary','max_age_days':7},
 'undp': {'id':'undp','title':'UNDP · Human Development Reports','url':'https://hdr.undp.org/data-center/documentation-and-downloads','method':'Scheduled official CSV auto-discovery','cadence':'Daily checks; annual HDR edition','max_age_days':45},
 'niti': {'id':'niti','title':'NITI Aayog · State Health Index','url':'https://www.niti.gov.in/node/366','method':'Reviewed report import','cadence':'Edition-based','max_age_days':90},
 'henley': {'id':'henley','title':'Henley & Partners','url':'https://www.henleyglobal.com/passport-index/methodology','method':'Publisher release; access required','cadence':'Check publisher release','max_age_days':45},
 'survey': {'id':'survey','title':'Ministry of Finance · Economic Survey','url':'https://www.indiabudget.gov.in/economicsurvey/','method':'Official chapters; reviewed figures','cadence':'Annual edition','max_age_days':45},
}
def wb(id,title,code,unit,category,definition,direction='neutral'):
 return dict(id=id,title=title,code=code,unit=unit,category=category,definition=definition,direction=direction,source_id='world-bank',kind='indicator',scope='world',methodology='World Development Indicators · '+code)
METRICS = {
 m['id']:m for m in [
 wb('gdp','GDP','NY.GDP.MKTP.CD','current US$','Economy','Gross domestic product at current US dollar prices. Exchange rates affect this measure.'),
 wb('gdp-growth','Real GDP growth','NY.GDP.MKTP.KD.ZG','%','Economy','Annual percentage growth of GDP at constant prices.'),
 wb('gdp-per-capita','GDP per capita','NY.GDP.PCAP.CD','current US$ per person','Economy','GDP divided by midyear population; this is not household income.'),
 wb('forex-reserves','Total reserves (incl. gold)','FI.RES.TOTL.CD','current US$','Economy','Foreign exchange, SDRs, IMF reserve position and gold holdings at current US dollar values.','higher'),
 wb('exports-gdp','Exports (% of GDP)','NE.EXP.GNFS.ZS','% of GDP','Economy','Value of all goods and market services provided to the rest of the world as a share of GDP.','higher'),
 wb('inflation','Consumer price inflation','FP.CPI.TOTL.ZG','%','Economy','Annual percentage change in the consumer price index.'),
 wb('population','Population','SP.POP.TOTL','people','Population','Total population, using the World Bank country/economy coverage.'),
 wb('life-expectancy','Life expectancy','SP.DYN.LE00.IN','years','Health','Life expectancy at birth, total population. A health measure, not an overall health index.','higher'),
 wb('infant-mortality','Infant mortality','SP.DYN.IMRT.IN','per 1,000 live births','Health','Deaths before age one per 1,000 live births.','lower'),
 wb('literacy-rate','Adult literacy rate','SE.ADT.LITR.ZS','% of adults 15+','Development','Percentage of people ages 15 and above who can read and write a short simple statement on everyday life.','higher'),
 wb('internet-users','Internet penetration','IT.NET.USER.ZS','% of population','Development','Individuals who have used the Internet from any location in the last three months.','higher'),
 wb('female-labour','Female labour participation','SL.TLF.CACT.FE.ZS','% of female pop. 15+','Development','Proportion of the female population ages 15 and older that is economically active (ILO modelled estimate).','higher'),
 wb('renewable-energy','Renewable energy share','EG.FEC.RNEW.ZS','% of final energy','Environment','Share of renewable energy in total final energy consumption.','higher'),
 wb('forest-area','Forest area','AG.LND.FRST.ZS','% of land area','Environment','Land under natural or planted stands of trees of at least 5 meters in situ, as a share of total land area.','higher'),
 dict(id='hdi',title='Human Development Index',unit='index (0–1)',category='Development',definition='Composite index of health, education and standard of living. Published country ranks are retained.',direction='higher',source_id='undp',kind='index',scope='world',methodology='UNDP HDR Composite Indices methodology'),
 dict(id='ihdi',title='Inequality-adjusted HDI',unit='index (0–1)',category='Development',definition='Human Development Index discounted for inequalities in health, education and income across the population.',direction='higher',source_id='undp',kind='indicator',scope='world',methodology='UNDP HDR Composite Indices methodology'),
 dict(id='gii',title='Gender Inequality Index',unit='index (0–1, lower is better)',category='Development',definition='Composite measure of gender-based disadvantage in reproductive health, empowerment and labour market participation.',direction='lower',source_id='undp',kind='index',scope='world',methodology='UNDP HDR Composite Indices methodology'),
 dict(id='phdi',title='Planetary Pressures-adjusted HDI',unit='index (0–1)',category='Environment',definition='Human Development Index adjusted for per capita CO₂ emissions and material footprint pressures on the planet.',direction='higher',source_id='undp',kind='indicator',scope='world',methodology='UNDP HDR Composite Indices methodology'),
 dict(id='passport',title='Henley Passport Index',unit='destinations',category='Mobility',definition='Passport access without a prior visa under the publisher’s rules. Rank and access score depend on the release.',direction='higher',source_id='henley',kind='index',scope='world',methodology='Henley Passport Index'),
 dict(id='state-health',title='State Health Index',unit='index score',category='Health',definition='Overall health performance within the publisher’s separate larger-state, smaller-state and Union Territory groups.',direction='higher',source_id='niti',kind='index',scope='states',methodology='NITI State Health Index · Round IV'),
 ]
}
HDI_URL='https://hdr.undp.org/sites/default/files/2026_HDR/HDR26_Composite_indices_complete_time_series.csv'
NITI_URL='https://www.niti.gov.in/sites/default/files/2023-02/NITI-WB_Health_Index_Report_24-12-21.pdf'
SURVEY_URL=SOURCES['survey']['url']
SURVEYS = [{
 'id':'2025-26','title':'Economic Survey 2025–26','source_url':SURVEY_URL,
 'description':'Explore the official chapters and statistical appendix. Figures remain attached to this edition; newer releases do not overwrite it.',
 'appendix_url':SURVEY_URL+'doc/Statistical-Appendix-in-English.pdf',
 'chapters':[
  {'id':str(i),'title':title,'source_url':SURVEY_URL+f'doc/eschapter/echap{i:02}.pdf'} for i,title in enumerate([
   'State of the economy','Fiscal developments','Monetary management and financial intermediation','External sector','Inflation','Agriculture and food management','Services','Industry','Investment and infrastructure','Environment and climate change','Education and health','Employment and skill development','Rural development and social progress','Evolution of the AI ecosystem in India','Urbanisation','From import substitution to strategic resilience',
  ],1)
 ]
}]

# Exact chapter links checked against the official edition catalogue.
SURVEYS[0]['chapters'][-1]['source_url']=SURVEY_URL+'doc/eschapter/echap16-1.pdf'
SURVEYS[0]['chapters'][-1]['id']='16-1'
SURVEYS[0]['chapters'].append({'id':'16-2','title':'Strategic resilience: the state, private sector and citizens','source_url':SURVEY_URL+'doc/eschapter/echap16-2.pdf'})
SURVEYS[0]['chapters'][0].update({
 'brief':'The opening chapter examines demand, investment and sectoral growth. The figures below are the Survey’s first advance estimates for FY2025–26; later statistical releases may revise them.',
 'figures':[
  {'title':'Real GDP growth','value':'7.4%','period':'FY2025–26','status':'First advance estimate','citation':'Chapter 1 · Table I.2a · printed page 9'},
  {'title':'Real GVA growth','value':'7.3%','period':'FY2025–26','status':'First advance estimate','citation':'Chapter 1 · Table I.2a · printed page 9'},
 ],
})

SOURCES['niti']['watch_url']='https://www.niti.gov.in/divisions/division/health-and-family-welfare'

# Catalogue metadata captured from the official 2025–26 edition on 15 Nov 2026.
import json as _json
from pathlib import Path as _Path
SURVEYS[0]['tables']=_json.loads((_Path(__file__).parents[1]/'data/stats/survey-2025-26-tables.json').read_text())
