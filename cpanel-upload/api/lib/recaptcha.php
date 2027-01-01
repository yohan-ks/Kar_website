<?php
declare(strict_types=1);

const KAR_RECAPTCHA_SITE_KEY = '6LcU7k0uAAAAAEDCJfjyaL1OUIcRSH-ul3mB1oXN';
const KAR_RECAPTCHA_PROJECT_ID = 'karstation-website';

function kar_assess_recaptcha(array $config, string $token, string $action, string $publicOrigin): string {
    $apiKey = $config['RECAPTCHA_API_KEY'] ?? '';
    if ($apiKey === '' || $publicOrigin === '') {
        return 'unavailable';
    }
    if ($token === '' || strlen($token) > 8192) {
        return 'denied';
    }
    $expectedHost = strtolower(parse_url($publicOrigin, PHP_URL_HOST) ?: '');
    $payload = json_encode([
        'event' => [
            'token' => $token,
            'siteKey' => KAR_RECAPTCHA_SITE_KEY,
            'expectedAction' => $action,
            'userAgent' => substr($_SERVER['HTTP_USER_AGENT'] ?? '', 0, 512),
        ],
    ]);
    $url = 'https://recaptchaenterprise.googleapis.com/v1/projects/' . KAR_RECAPTCHA_PROJECT_ID . '/assessments';
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'X-Goog-Api-Key: ' . $apiKey],
        CURLOPT_POSTFIELDS => $payload,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 12,
    ]);
    $raw = curl_exec($ch);
    $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    if ($raw === false || $code < 200 || $code >= 300) {
        return 'unavailable';
    }
    $assessment = json_decode($raw, true);
    $props = $assessment['tokenProperties'] ?? [];
    $score = $assessment['riskAnalysis']['score'] ?? null;
    $hostname = strtolower((string) ($props['hostname'] ?? ''));
    $minScore = 0.5;
    if (($props['valid'] ?? false) !== true || ($props['action'] ?? '') !== $action) {
        return 'denied';
    }
    if ($hostname !== $expectedHost) {
        return 'denied';
    }
    if (!is_numeric($score) || $score < $minScore || $score > 1) {
        return 'denied';
    }
    return 'allowed';
}