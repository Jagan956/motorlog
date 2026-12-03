import {clean} from './validation.mjs';

const groups=[
  ['theft','stolen','steal','steals','burglary','stealing'],['deductible','excess','deductibles','deduction'],
  ['expiry','expires','expire','expiration','ends','until'],['premium','premiums','price','cost'],
  ['damage','damages','damaged'],['accident','accidental','accidents'],
  ['exclusion','excludes','exclusions','excluded'],['insurer','provider'],
  ['registration','registration','regn','plate'],['liability','liabilities']
];
const stop=new Set('where when what which how is are do does did my the a an of in under on and or to for i me you your mention mentions mentioned say says about show find give please tell policy document certificate this that it am was were happens someone get gets much will can with coverage cover covered by have has if motor vehicle bike word wording page'.split(' '));
const tokens=text=>(text.toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]+/gu) || []);
export function searchTerms(question) {
  const words=[...new Set(tokens(clean(question,'search question',2,240)).filter(w=>!stop.has(w)))];
  return words.map(word=>groups.find(g=>g.includes(word)) || [word]);
}
export function searchPage(index,terms) {
  if(!terms.length) return [];
  const hits=[];
  for(const line of index.lines) {
    const words=new Set(tokens(line.text));
    const matched=terms.filter(group=>group.some(w=>words.has(w))).length;
    if(matched>=Math.max(1,Math.ceil(terms.length*.6)))
      hits.push({page:index.page,box:line.box,text:line.text,score:matched});
  }
  return hits.sort((a,b)=>b.score-a.score).slice(0,12);
}
