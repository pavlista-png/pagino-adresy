import test from 'node:test';
import assert from 'node:assert/strict';
import { checkEmail, checkPhone } from '../src/contact.js';
const err = (code) => Promise.reject(Object.assign(new Error(code), { code }));
const dns = {
  resolveMx: (d) => ({ 'firma.cz': () => Promise.resolve([{ exchange: 'mx.firma.cz' }]), 'bezposty.cz': () => Promise.resolve([{ exchange: '' }]),
    'jen-a.cz': () => err('ENODATA'), 'prazdna.cz': () => err('ENODATA'), 'pomala.cz': () => err('ETIMEOUT') }[d] ?? (() => err('ENOTFOUND')))(),
  resolve4: (d) => (d === 'jen-a.cz' ? Promise.resolve(['1.2.3.4']) : err('ENODATA')), resolve6: () => err('ENODATA'),
};
for (const [i, status, suggestion = null] of [
  ['jan.novak@seznam.cz', 'valid'], [' Jan.Novak@Seznam.CZ ', 'valid'], ['jan+foto@gmail.com', 'valid'], ['info@firma.cz', 'valid'],
  ['jan@gmial.com', 'suggestion', 'jan@gmail.com'], ['jan@gmail.con', 'suggestion', 'jan@gmail.com'], ['jan@gmail.cz', 'suggestion', 'jan@gmail.com'],
  ['jan@seznma.cz', 'suggestion', 'jan@seznam.cz'], ['jan@seznam', 'suggestion', 'jan@seznam.cz'], ['jan@seznamcz', 'suggestion', 'jan@seznam.cz'],
  ['jan@seznam,cz', 'suggestion', 'jan@seznam.cz'], ['jan@@seznam.cz', 'suggestion', 'jan@seznam.cz'], ['jan novak@seznam.cz', 'suggestion', 'jannovak@seznam.cz'],
  ['jiří@seznam.cz', 'suggestion', 'jiri@seznam.cz'], ['info@firma.con', 'suggestion', 'info@firma.com'], ['jan@email.cz', 'valid'], ['jan@email.com', 'valid'],
  ['jan', 'invalid'], ['@seznam.cz', 'invalid'], ['', 'invalid'], ['a@b@seznam.cz', 'invalid'],
  ['x@neexistuje-abc.cz', 'domain_not_found'], ['x@bezposty.cz', 'domain_not_found'], ['x@prazdna.cz', 'domain_not_found'], ['x@jen-a.cz', 'valid'], ['x@pomala.cz', 'valid'],
]) test(`e-mail: ${i}`, async () => {
  const r = await checkEmail(i, dns);
  assert.equal(r.status, status, JSON.stringify(r)); assert.equal(r.suggestion, suggestion);
  if (i === 'x@pomala.cz') assert.equal(r.domainChecked, false);
});
for (const [i, c, status, want] of [
  ['777 123 456', 'CZ', 'valid', '+420777123456'], ['+420777123456', 'CZ', 'valid', '+420777123456'], ['00420 777 123 456', '', 'valid', '+420777123456'],
  ['420777123456', 'CZ', 'valid', '+420777123456'], ['tel.: 777-123-456', 'CZ', 'valid', '+420777123456'], ['584 411 111', 'Česko', 'valid', '+420584411111'],
  ['0905 123 456', 'SK', 'valid', '+421905123456'], ['905123456', 'Slovensko', 'valid', '+421905123456'], ['+421905123456', 'CZ', 'valid', '+421905123456'],
  ['0905 123 456', 'CZ', 'suggestion', '+421 905 123 456'], ['+420420777123456', 'CZ', 'suggestion', '+420 777 123 456'],
  ['777 123 45', 'CZ', 'invalid', 'too_short'], ['777 123 4567', 'CZ', 'invalid', 'too_long'], ['123456789', 'CZ', 'invalid', 'not_assigned'],
  ['abc', 'CZ', 'invalid', 'format'], ['', 'CZ', 'invalid', 'empty'], ['+49 1512 3456789', 'CZ', 'valid', '+4915123456789'],
]) test(`telefon: ${i} (${c})`, () => {
  const r = checkPhone(i, c);
  assert.equal(r.status, status, JSON.stringify(r)); assert.equal(r.phone ?? r.suggestion ?? r.reason, want);
});
test('mobil a pevná', () => { assert.equal(checkPhone('777123456').mobile, true); assert.equal(checkPhone('584411111').mobile, false); });
