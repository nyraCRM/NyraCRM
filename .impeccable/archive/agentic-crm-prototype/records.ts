export const stages = ['Discovery', 'Evaluation', 'Proposal', 'Negotiation'] as const;
export const statuses = ['New', 'In progress', 'Qualified'] as const;
export type Lead = {
  id: string; name: string; company: string; title: string; source: string;
  status: typeof statuses[number]; owner: string; note: string; followUp: string;
};
export type Deal = {
  id: string; company: string; contact: string; amount: number;
  stage: typeof stages[number]; owner: string; next: string; leadId?: string;
};
export type Workspace = { leads: Lead[]; deals: Deal[] };

const people = [
  ['Mira Patel','Aster Labs','VP of Operations','Inbound','In progress','Requested a walkthrough for the operations team.'],
  ['Theo Kim','Forma Works','Head of Growth','Referral','New','Referred by the founder after a product workshop.'],
  ['Ada Morgan','Orbit Foundry','Revenue Director','Event','Qualified','Confirmed the buying team and a December evaluation.'],
  ['Robin Diaz','Fieldwork','Sales Director','Inbound','New','Looking for a shared view of active accounts.'],
  ['Elena Torres','Cedar Supply','Operations Lead','Event','In progress','Discussed handoffs between sales and operations.'],
  ['Noah Bennett','Northline Studio','Founder','Referral','New','Runs sales directly and wants a simpler qualification process.'],
  ['Emil Chen','Hearth Systems','Head of Sales','Inbound','Qualified','Requested an evaluation with the account team.'],
  ['Sofia Park','Meridian Environmental Research Group','Director of Partnerships','Referral','In progress','Needs a record of commitments across regional teams.']
] as const;
const sampleFollowUps: Record<number, string> = {
  0: '2026-12-03', 2: '2026-12-04', 4: '2026-12-08', 6: '2026-12-09',
};
export const initial: Workspace = {
  leads: people.map(([name,company,title,source,status,note],i)=>({
    id:'lead-'+i,name,company,title,source,status,note,owner:i%3?'Alex Rivera':'Sam Green',followUp:sampleFollowUps[i] ?? ''
  })),
  deals: [
    ['Caldera','Iris West',24000,0,'Confirm buying committee'],
    ['Hinterland','Grace Lee',18500,0,'Schedule discovery call'],
    ['Canopy Studio','Owen Bell',42000,1,'Review pilot results'],
    ['Luma Works','Aria Cole',32000,1,'Confirm technical requirements'],
    ['Kiteframe','Eli Ross',56000,2,'Walk through the proposal'],
    ['Atlas Point','Leila Shah',38000,3,'Review commercial terms']
  ].map(([company,contact,amount,stage,next],i)=>({id:'deal-'+i,company:String(company),contact:String(contact),amount:Number(amount),stage:stages[Number(stage)],owner:'Alex Rivera',next:String(next)}))
};
