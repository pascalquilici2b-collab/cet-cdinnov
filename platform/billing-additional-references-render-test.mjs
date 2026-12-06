/** Real Python renderer/XML adapter parity, synthetic documents only. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {invoiceFixture} from './billing-payments-fixture.mjs';
import {normalizeDraft,calculateBilling} from './billing-domain.ts';
import {facturXSeed} from './billing-facturx.ts';
import {billingCanonicalJSON} from './billing-issuance.ts';

const interpreter=process.env.BILLING_TEST_PYTHON||resolve('.private/facturx-venv/bin/python');
const run=(program,input)=>{
 const child=spawnSync(interpreter,['-c',program],{input:JSON.stringify(input),encoding:'utf8',env:{...process.env,PYTHONPATH:resolve('facturx-service'),PYTHONIOENCODING:'utf-8'},maxBuffer:5*1024*1024});
 assert.equal(child.status,0,child.stderr);return JSON.parse(child.stdout);
};
const references=[{label:' N° de Chrono ',value:' CHRONO-ÉTÉ-0007 '},{label:'N° OTP',value:'0.9876543.001'},{label:'Référence libre <A> & B',value:'Contrôle « énergie » <démonstration> & suivi'},{label:'N° OTP',value:'SECONDE-VALEUR'}];

test('additional references preserve independent Python/TS snapshots and existing XML reference semantics',()=>{
 const legacy=invoiceFixture(),withReferences={...legacy,references:{...legacy.references,additionalReferences:references}},blank={...legacy,references:{...legacy.references,additionalReferences:[]}};
 const values=[legacy,withReferences,blank].map(raw=>{const document=normalizeDraft(raw),invoice=facturXSeed(document,'TEST-EXTRA-001');return{document,invoice,hash:createHash('sha256').update(billingCanonicalJSON({schemaVersion:1,document,totals:calculateBilling(document)})).digest('hex')};});
 assert.equal('additionalReferences' in values[0].document.references,false);assert.deepEqual(values[2].document.references.additionalReferences,[]);
 for(const reference of references)assert.ok(values[1].invoice.notes.description.includes(reference.label.trim()+' : '+reference.value.trim()));
 assert.deepEqual({...values[1].invoice,notes:values[0].invoice.notes},values[0].invoice,'No amounts, dates or standard references are repurposed');
 assert.deepEqual(values[0].invoice,values[2].invoice);
 const checked=run(`import json,sys
from lxml import etree
from cdi_facturx.billing_document import DraftDocument
from cdi_facturx.billing_issuance import invoice_from_document,snapshot_hash
from cdi_facturx.models import Invoice
from cdi_facturx.xml_invoice import create_xml,NS
results=[]
for value in json.load(sys.stdin):
 d=DraftDocument.model_validate(value['document'])
 assert d.model_dump()==value['document']
 assert snapshot_hash(d)==value['hash']
 invoice=invoice_from_document(d,'TEST-EXTRA-001')
 assert invoice.model_dump(mode='json')==Invoice.model_validate(value['invoice']).model_dump(mode='json')
 root=etree.fromstring(create_xml(invoice,'en16931'))
 results.append(root.xpath('//ram:IncludedNote[ram:SubjectCode="AAI"]/ram:Content/text()',namespaces=NS))
print(json.dumps(results,ensure_ascii=False))`,values);
 assert.equal(checked.length,3);assert.deepEqual(checked[0],checked[2]);for(const reference of references)assert.ok(checked[1][0].includes(reference.label.trim()+' : '+reference.value.trim()));
});

test('maximum permitted references and existing long notes fit the shared XML note bound without truncation',()=>{
 const raw=invoiceFixture();raw.title='T'.repeat(300);raw.description='D'.repeat(4000);raw.notes='N'.repeat(10000);raw.seller.legal='S'.repeat(1000);raw.buyer.legal='B'.repeat(1000);raw.references.additionalReferences=Array.from({length:20},(_,i)=>({label:'L'.repeat(78)+String(i).padStart(2,'0'),value:'V'.repeat(298)+String(i).padStart(2,'0')}));
 const invoice=facturXSeed(raw,'TEST-EXTRA-MAX');assert.ok(invoice.notes.description.length>20000&&invoice.notes.description.length<=30000);
 const result=run(`import json,sys
from cdi_facturx.models import Invoice
from cdi_facturx.xml_invoice import create_xml
value=Invoice.model_validate(json.load(sys.stdin))
xml=create_xml(value,'en16931')
print(json.dumps({'description':value.notes.description,'xmlBytes':len(xml)}))`,invoice);
 assert.equal(result.description,invoice.notes.description);assert.ok(result.xmlBytes>20000);
});
