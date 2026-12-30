// Klíč je v odkazu za znakem #, takže se neposílá na server ani neukládá do logu.
const key = decodeURIComponent(location.hash.slice(1));
if (key) Adresy.headers({ 'X-Api-Key': key });
const show = (r) => { document.getElementById('o').textContent = JSON.stringify(r, null, 2); };
document.querySelector('form').addEventListener('submit', (e) => e.preventDefault());
Adresy.attach({ street: '#s', city: '#c', zip: '#z', country: '#k', onResult: show });
Adresy.email('#e', { onResult: show });
Adresy.phone('#t', { country: '#k', onResult: show });
