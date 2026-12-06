"""Synthetic reference contract, pagination, immutable issuance and XML notes."""
import base64
from copy import deepcopy
from hashlib import sha256
import io
import json
import os
import re
import unittest

from lxml import etree
from pydantic import ValidationError
from pypdf import PdfReader

from cdi_facturx.billing_document import DraftDocument
from cdi_facturx.billing_issuance import (IssuedRequest, canonical, generate_issued,
                                        invoice_from_document, snapshot_hash, validate_document)
from cdi_facturx.document_pdf import DocumentPDFError, render_document
from cdi_facturx.xml_invoice import create_xml, NS
from tests.test_billing_issuance import document, envelope
from tests.test_document_pdf import extract
import tests.test_document_pdf as pdf_tests


REFERENCES = [{'label': 'N° de Chrono', 'value': 'CHRONO-ÉTÉ-0042'},
              {'label': 'N° OTP', 'value': '0.9876543.001'},
              {'label': 'Libellé libre <A> & B', 'value': 'Pièce « validée » <test> & contrôle'},
              {'label': 'N° OTP', 'value': 'DOUBLON-VOULU'}]


def bound_envelope(raw):
    d = DraftDocument.model_validate(raw)
    value = envelope(); value['document'] = d.model_dump(); value['snapshotSha256'] = snapshot_hash(d)
    binding = {'schemaVersion': 1, 'id': value['id'], 'documentId': value['documentId'], 'version': value['documentVersion'],
               'issuerSiren': value['issuerSiren'], 'number': value['number'], 'issueDate': d.issueDate, 'snapshotSha256': value['snapshotSha256']}
    value['envelopeSha256'] = sha256(canonical(binding).encode()).hexdigest()
    return value


class AdditionalReferencesTests(unittest.TestCase):
    def test_absence_preserves_original_snapshot_and_blank_rows_preserve_pdf(self):
        raw = document()
        d = DraftDocument.model_validate(raw)
        self.assertNotIn('additionalReferences', d.model_dump()['references'])
        expected = sha256(canonical({'schemaVersion': 1, 'document': raw, 'totals': d.calculated()}).encode()).hexdigest()
        self.assertEqual(snapshot_hash(d), expected)
        original = render_document(d.model_dump(), d.calculated())
        for rows in ([], [{'label': '', 'value': ''}], [{'label': '  ', 'value': '  '}]):
            changed = deepcopy(raw); changed['references']['additionalReferences'] = rows
            checked = DraftDocument.model_validate(changed)
            self.assertEqual(checked.model_dump()['references']['additionalReferences'], rows)
            self.assertEqual(render_document(checked.model_dump(), checked.calculated()), original)

    def test_accents_escaping_order_duplicates_and_real_issued_pdf(self):
        raw = document(); raw['references']['additionalReferences'] = deepcopy(REFERENCES)
        raw['references']['additionalReferences'][0]['label'] = 'N° de Chron' + 'o\u0301'
        d = DraftDocument.model_validate(raw)
        self.assertEqual(d.references.additionalReferences[0].label, 'N° de Chronó')
        value = bound_envelope(raw)
        before = deepcopy(value)
        result = generate_issued(IssuedRequest.model_validate(value), electronic=False)
        self.assertEqual(value, before)
        pdf = base64.b64decode(result['artifacts'][0]['base64'])
        text = extract(pdf)
        self.assertNotIn('BROUILLON', text)
        for reference in d.references.additionalReferences:
            self.assertIn(reference.label, text)
            self.assertIn(reference.value, text)
        self.assertEqual(text.count('N° OTP'), 2)
        self.assertLess(text.index('CHRONO-ÉTÉ-0042'), text.index('0.9876543.001'))
        pdf_tests.DocumentPDFTests().assert_page_layout(pdf)
        changed = deepcopy(value); changed['document']['references']['additionalReferences'][0]['value'] = 'CHANGED'
        with self.assertRaises(ValidationError):
            IssuedRequest.model_validate(changed)

    def test_twenty_maximum_width_references_paginate_without_loss_or_overlap(self):
        raw = document()
        rows = [{'label': ('Référence longue %02d ' % i + 'énergie & <étude> ' * 8)[:80],
                 'value': ('REF-%02d-DÉBUT-' % i + 'IDENTIFIANT-SANS-ESPACE-' * 18)[:286] + '-FIN-%02d' % i} for i in range(20)]
        raw['references']['additionalReferences'] = rows
        for siren in ('732829320', '322556580'):
            raw['seller']['siren'] = siren
            d = DraftDocument.model_validate(raw)
            pdf = render_document(d.model_dump(), d.calculated(), number='TEST-REFERENCES-0020', issued=True)
            text = re.sub(r'\s+', '', extract(pdf))
            for reference in rows:
                self.assertIn(re.sub(r'\s+', '', reference['label']), text)
                self.assertIn(re.sub(r'\s+', '', reference['value']), text)
            self.assertGreater(pdf_tests.DocumentPDFTests().assert_page_layout(pdf), 1)

    def test_schema_bounds_controls_partial_rows_and_unsupported_pdf_glyph(self):
        invalid = [None, {}, REFERENCES * 6, [{'label': 'L' * 81, 'value': 'V'}],
                   [{'label': 'L', 'value': 'V' * 301}], [{'label': 'L', 'value': 'V', 'unexpected': 'X'}]]
        invalid += [[{'label': 'L', 'value': 'VALUE' + control}] for control in ('\n', '\r', '\t', '\x00', '\x81', '\x85', '\u2028', '\u2029')]
        for rows in invalid:
            raw = document(); raw['references']['additionalReferences'] = rows
            with self.subTest(rows=rows), self.assertRaises(ValidationError):
                DraftDocument.model_validate(raw)
        for row in ({'label': 'N° OTP', 'value': ''}, {'label': '', 'value': 'VALUE'}):
            raw = document(); raw['references']['additionalReferences'] = [row]
            d = DraftDocument.model_validate(raw)
            self.assertIn('À compléter' if row['label'] else 'Référence supplémentaire', extract(render_document(d.model_dump(), d.calculated())))
            with self.assertRaises(ValueError):
                validate_document(d, electronic=False)
        raw = document(); raw['references']['additionalReferences'] = [{'label': 'Libellé', 'value': '\U0001f680'}]
        d = DraftDocument.model_validate(raw)
        with self.assertRaises(DocumentPDFError):
            render_document(d.model_dump(), d.calculated())

    def test_xml_uses_existing_note_without_reinterpreting_standard_references(self):
        raw = document(); raw['references']['additionalReferences'] = deepcopy(REFERENCES)
        d = DraftDocument.model_validate(raw)
        invoice = invoice_from_document(d, 'TEST-XML-REFERENCES')
        legacy = invoice_from_document(DraftDocument.model_validate(document()), 'TEST-XML-REFERENCES')
        self.assertEqual(invoice.buyer_reference, legacy.buyer_reference)
        self.assertEqual(invoice.order_reference, legacy.order_reference)
        self.assertEqual(invoice.contract_reference, legacy.contract_reference)
        self.assertEqual(invoice.totals, legacy.totals)
        xml = etree.fromstring(create_xml(invoice, 'en16931'))
        notes = xml.xpath('//ram:IncludedNote[ram:SubjectCode="AAI"]/ram:Content/text()', namespaces=NS)
        self.assertEqual(len(notes), 1)
        for reference in REFERENCES:
            self.assertIn(reference['label'] + ' : ' + reference['value'], notes[0])
        self.assertEqual(notes[0].count('N° OTP :'), 2)
        raw.update(title='T' * 300, description='D' * 4000, notes='N' * 10000)
        raw['seller']['legal'] = 'S' * 1000; raw['buyer']['legal'] = 'B' * 1000
        raw['references']['additionalReferences'] = [{'label': 'L' * 80, 'value': 'V' * 300} for _ in range(20)]
        maximum = invoice_from_document(DraftDocument.model_validate(raw), 'TEST-XML-MAX')
        self.assertGreater(len(maximum.notes.description), 20000)
        self.assertLessEqual(len(maximum.notes.description), 30000)
        self.assertTrue(create_xml(maximum, 'en16931'))

    @unittest.skipUnless(os.getenv('BILLING_FULL_RUNTIME') == '1', 'Explicit full native runtime required')
    def test_native_pdfa_facturx_keeps_rendered_and_embedded_references(self):
        raw = document(); raw['references']['additionalReferences'] = deepcopy(REFERENCES)
        value = IssuedRequest.model_validate(bound_envelope(raw))
        result = generate_issued(value)
        artifacts = {item['kind']: base64.b64decode(item['base64']) for item in result['artifacts']}
        report = json.loads(artifacts['validation'])
        self.assertTrue(report['valid']); self.assertTrue(all(report['checks'].values()))
        reader = PdfReader(io.BytesIO(artifacts['pdf']))
        self.assertEqual(list(reader.attachments['factur-x.xml']), [artifacts['xml']])
        text = '\n'.join(page.extract_text() for page in reader.pages)
        for reference in REFERENCES:
            self.assertIn(reference['label'], text); self.assertIn(reference['value'], text)
        xml = etree.fromstring(artifacts['xml'])
        notes = xml.xpath('//ram:IncludedNote[ram:SubjectCode="AAI"]/ram:Content/text()', namespaces=NS)
        for reference in REFERENCES:
            self.assertIn(reference['label'] + ' : ' + reference['value'], notes[0])


if __name__ == '__main__':
    unittest.main()
