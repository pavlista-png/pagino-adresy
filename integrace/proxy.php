<?php
// Prostředník mezi košíkem na pagino.cz a službou adres. Klíč zůstává na serveru.
// Směrovat sem POST /adresy/suggest, /city, /validate, /email a /phone.
// Nastavit proměnné prostředí ADRESY_URL (https://….run.app) a ADRESY_KLIC.
declare(strict_types=1);

function adresyKonec(int $kod, string $telo): never
{
    http_response_code($kod);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    echo $telo;
    exit;
}

$cesta = basename((string) parse_url($_SERVER['REQUEST_URI'] ?? '', PHP_URL_PATH));
if (!in_array($cesta, ['suggest', 'city', 'validate', 'email', 'phone'], true)) {
    adresyKonec(404, '{"error":"not_found"}');
}
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    adresyKonec(405, '{"error":"use_post"}');
}
// Jen vlastní web, ne cizí stránky.
if (!in_array($_SERVER['HTTP_SEC_FETCH_SITE'] ?? 'same-origin', ['same-origin', 'same-site'], true)) {
    adresyKonec(403, '{"error":"forbidden"}');
}
$telo = (string) file_get_contents('php://input', false, null, 0, 4001);
if (strlen($telo) > 4000) {
    adresyKonec(413, '{"error":"too_large"}');
}
// Je-li před webem CDN nebo proxy, dosadit skutečnou adresu zákazníka místo REMOTE_ADDR.
$ch = curl_init(rtrim((string) getenv('ADRESY_URL'), '/') . '/' . $cesta);
curl_setopt_array($ch, [
    CURLOPT_POSTFIELDS => $telo,
    CURLOPT_HTTPHEADER => [
        'Content-Type: application/json',
        'X-Api-Key: ' . getenv('ADRESY_KLIC'),
        'X-Client-IP: ' . ($_SERVER['REMOTE_ADDR'] ?? ''),
    ],
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_CONNECTTIMEOUT => 1,
    CURLOPT_TIMEOUT => 3,
]);
$odpoved = curl_exec($ch);
$kod = curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
if ($odpoved === false || in_array($kod, [0, 401, 403], true) || $kod >= 500) {
    adresyKonec(503, '{"error":"unavailable"}'); // formulář funguje dál bez našeptávání
}
adresyKonec($kod, $odpoved);
