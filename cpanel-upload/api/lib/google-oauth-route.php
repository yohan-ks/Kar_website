<?php
declare(strict_types=1);

const KAR_GOOGLE_CHECKOUT = '/account/signup/?open=1&resume=checkout';
const KAR_GOOGLE_SUBSCRIBED = '/account/signup/?open=1&subscribed=1';

function kar_google_with_account(string $url, string $email): string {
    $email = strtolower(trim($email));
    if ($email === '' || !preg_match('/^[^\s@]{1,64}@[^\s@]{1,190}$/', $email)) {
        return $url;
    }
    $join = str_contains($url, '?') ? '&' : '?';
    return $url . $join . 'account=' . rawurlencode($email);
}

function kar_google_split_contact(string $name): array {
    $name = trim($name);
    if ($name === '') {
        return ['firstName' => '', 'lastName' => ''];
    }
    $parts = preg_split('/\s+/u', $name, 2) ?: [];
    return [
        'firstName' => mb_substr((string) ($parts[0] ?? ''), 0, 80),
        'lastName' => mb_substr((string) ($parts[1] ?? ''), 0, 80),
    ];
}

/** @param array<string, mixed> $created */
function kar_google_accept_signup_create(array $created): string {
    if (($created['conflict'] ?? false) === true) {
        return 'conflict';
    }
    if (($created['created'] ?? false) === true) {
        return 'created';
    }
    return 'continue';
}

function kar_google_vendor_session_allowed(string $sessionUrl): bool {
    if ($sessionUrl === '') {
        return false;
    }
    $parts = parse_url($sessionUrl);
    if (!is_array($parts)) {
        return false;
    }
    $host = strtolower((string) ($parts['host'] ?? ''));
    $scheme = strtolower((string) ($parts['scheme'] ?? ''));
    $path = (string) ($parts['path'] ?? '');
    if ($scheme !== 'https' || $host !== 'qa.vendor.karstation.com') {
        return false;
    }
    if ($path !== '/session' && $path !== '/session/handoff' && !preg_match('#^/session/handoff/[A-Za-z0-9_-]{43}$#', $path)) {
        return false;
    }
    parse_str((string) ($parts['query'] ?? ''), $query);
    $handoff = (string) ($query['handoff'] ?? '');
    if ($handoff === '') {
        foreach ($query as $key => $value) {
            if ($value === '' && preg_match('/^[A-Za-z0-9_-]{43}$/', (string) $key)) {
                $handoff = (string) $key;
                break;
            }
        }
    }
    if (!preg_match('/^[A-Za-z0-9_-]{43}$/', $handoff)) {
        return false;
    }
    if (isset($query['accessToken']) || isset($query['refreshToken'])) {
        return false;
    }
    $next = (string) ($query['next'] ?? '');
    if ($next !== '' && $next !== '/app/dashboard' && !str_starts_with($next, '/app/my-profile')) {
        return false;
    }
    return true;
}

/** @param array<string, mixed> $input */
function kar_google_post_auth_route(array $input): array {
    $intent = ($input['intent'] ?? '') === 'signup' ? 'signup' : 'login';
    $exists = ($input['exists'] ?? false) === true;
    $subscribed = ($input['subscribed'] ?? false) === true;
    $sessionUrl = is_string($input['sessionUrl'] ?? null) ? $input['sessionUrl'] : '';
    if (!kar_google_vendor_session_allowed($sessionUrl)) {
        $sessionUrl = '';
    }
    $destination = is_string($input['destination'] ?? null) ? $input['destination'] : '/';
    if ($destination === '' || $destination[0] !== '/' || str_starts_with($destination, '//') || str_contains($destination, '://')) {
        $destination = '/';
    }
    $email = is_string($input['email'] ?? null) ? strtolower(trim($input['email'])) : '';

    if ($intent === 'signup' && !$exists) {
        return [
            'kind' => 'checkout',
            'notice' => 'account-created',
            'destination' => kar_google_with_account(KAR_GOOGLE_CHECKOUT, $email),
            'sessionUrl' => '',
        ];
    }
    if (!$exists) {
        return [
            'kind' => 'missing',
            'notice' => 'account-missing',
            'destination' => $destination,
            'sessionUrl' => '',
        ];
    }
    if ($subscribed) {
        if ($sessionUrl !== '') {
            return [
                'kind' => 'portal',
                'notice' => 'signed-in',
                'destination' => $sessionUrl,
                'sessionUrl' => $sessionUrl,
            ];
        }
        return [
            'kind' => 'subscribed',
            'notice' => 'already-subscribed',
            'destination' => kar_google_with_account(KAR_GOOGLE_SUBSCRIBED, $email),
            'sessionUrl' => '',
        ];
    }
    return [
        'kind' => 'checkout',
        'notice' => 'account-created',
        'destination' => kar_google_with_account(KAR_GOOGLE_CHECKOUT, $email),
        'sessionUrl' => '',
    ];
}
