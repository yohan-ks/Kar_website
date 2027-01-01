<?php
declare(strict_types=1);

function kar_payment_success_url(array $config): string {
    $forced = trim($config['WEBSITE_CHECKOUT_SUCCESS_URL'] ?? '');
    if (preg_match('#^https://[a-z0-9.-]+/account/payment-success/?$#i', $forced)) {
        return rtrim($forced, '/') . '/';
    }
    $origin = rtrim($config['PAYMENT_SUCCESS_ORIGIN'] ?? $config['PUBLIC_ORIGIN'] ?? '', '/');
    if (preg_match('#^https://[a-z0-9.-]+$#i', $origin)) {
        return $origin . '/account/payment-success/';
    }
    return '';
}

function kar_payment_page_allowed(string $url): bool {
    $host = strtolower(parse_url($url, PHP_URL_HOST) ?: '');
    $scheme = strtolower(parse_url($url, PHP_URL_SCHEME) ?: '');
    return $scheme === 'https' && ($host === 'paycorp.lk' || str_ends_with($host, '.paycorp.lk'));
}

/** @return array{configured:bool,connected:bool,status:int,data:array<string,mixed>} */
function kar_post_payment_service(array $config, string $path, array $body): array {
    $base = rtrim($config['PAYMENT_SERVICE_URL'] ?? '', '/');
    $key = $config['WEBSITE_PAYMENT_KEY'] ?? '';
    if ($base === '' || $key === '' || !preg_match('#^https://[a-z0-9.-]+$#i', $base)) {
        return ['configured' => false, 'connected' => false, 'status' => 0, 'data' => []];
    }
    $ch = curl_init($base . $path);
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_HTTPHEADER => [
            'Accept: application/json',
            'Content-Type: application/json',
            'X-Website-Payment-Key: ' . $key,
        ],
        CURLOPT_POSTFIELDS => json_encode($body),
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 30,
    ]);
    $raw = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $ok = $raw !== false;
    curl_close($ch);
    $data = $ok && is_string($raw) ? (json_decode($raw, true) ?: []) : [];
    return ['configured' => true, 'connected' => $ok, 'status' => $status, 'data' => is_array($data) ? $data : []];
}

function kar_start_subscription_checkout(array $config, array $checkout): string {
    $email = $checkout['owner']['email'] ?? '';
    $discountVerified = !empty($checkout['code']) && ($checkout['country'] ?? '') === 'LK';
    $price = kar_calculate_price(
        $checkout['plan'],
        (int) $checkout['users'],
        $checkout['country'],
        $discountVerified
    );
    $amountUsd = $price['monthlyTotalCents'] / 100;
    if ($amountUsd <= 0 || $amountUsd > 100000) {
        throw new RuntimeException('The payment amount is not valid.');
    }
    $successUrl = kar_payment_success_url($config);
    if ($successUrl === '') {
        throw new RuntimeException('Payment success URL is not configured.');
    }
    $vendorId = function_exists('kar_resolve_checkout_vendor_id')
        ? kar_resolve_checkout_vendor_id($config, $email)
        : trim($config['SUBSCRIPTION_CHECKOUT_VENDOR_ID'] ?? '');
    if ($vendorId === '' || strlen($vendorId) > 64) {
        throw new RuntimeException('The account is not ready for payment. Identity lookup did not return a vendor id.');
    }
    $started = kar_post_payment_service($config, '/api/v1/payment-service/payments/website-checkout', [
        'vendorId' => $vendorId,
        'email' => $email,
        'amountUsd' => $amountUsd,
        'successUrl' => $successUrl,
    ]);
    if (!$started['configured']) {
        throw new RuntimeException('Payment is not configured.');
    }
    $paymentPageUrl = is_string($started['data']['paymentPageUrl'] ?? null) ? $started['data']['paymentPageUrl'] : '';
    if (!$started['connected'] || $started['status'] < 200 || $started['status'] >= 300 || $paymentPageUrl === '') {
        $message = 'The payment page could not be opened.';
        if ($started['status'] === 403) {
            $message .= ' The website payment key was refused.';
        }
        throw new RuntimeException($message);
    }
    if (!kar_payment_page_allowed($paymentPageUrl)) {
        throw new RuntimeException('The payment page could not be opened.');
    }
    return $paymentPageUrl;
}

function kar_normalize_card_setup_query(string $query): string {
    parse_str($query, $params);
    if (!is_array($params)) {
        $params = [];
    }
    if (empty($params['session'])) {
        $sessionId = $params['session-id'] ?? $params['sessionId'] ?? '';
        if (is_string($sessionId) && $sessionId !== '') {
            $params['session'] = $sessionId;
        }
    }
    return http_build_query($params);
}

function kar_payment_complete_redirect_allowed(string $location, array $config): bool {
    $parts = parse_url($location);
    if (!is_array($parts)) {
        return false;
    }
    $path = rtrim((string) ($parts['path'] ?? ''), '/');
    if ($path !== '/account/payment-success') {
        return false;
    }
    $host = strtolower((string) ($parts['host'] ?? ''));
    $scheme = strtolower((string) ($parts['scheme'] ?? ''));
    if ($scheme === 'https' && ($host === 'karstation.com' || str_ends_with($host, '.karstation.com'))) {
        return true;
    }
    $origin = rtrim($config['PAYMENT_SUCCESS_ORIGIN'] ?? $config['PUBLIC_ORIGIN'] ?? '', '/');
    $expected = parse_url($origin);
    return is_array($expected)
        && strtolower((string) ($expected['host'] ?? '')) === $host
        && strtolower((string) ($expected['scheme'] ?? '')) === $scheme;
}

/** @return array{redirect:string,status:int} */
function kar_handle_card_setup_return(array $config, string $query): array {
    $success = kar_payment_success_url($config);
    $failed = ($success !== '' ? $success : '/account/payment-success/') . '?payment=failed';
    $normalized = kar_normalize_card_setup_query($query);
    parse_str($normalized, $params);
    if (!is_array($params) || empty($params['session'])) {
        return ['redirect' => $failed, 'status' => 303];
    }
    $base = rtrim($config['PAYMENT_SERVICE_URL'] ?? '', '/');
    if ($base === '' || !preg_match('#^https://[a-z0-9.-]+$#i', $base)) {
        return ['redirect' => $failed, 'status' => 303];
    }
    $url = $base . '/api/v1/payment-service/payments/card-setup/complete?' . $normalized;
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_HEADER => true,
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_TIMEOUT => 45,
        CURLOPT_CONNECTTIMEOUT => 8,
    ]);
    $raw = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    if ($raw === false || $status < 300 || $status >= 400) {
        return ['redirect' => $failed, 'status' => 303];
    }
    $location = '';
    foreach (explode("\r\n", (string) $raw) as $line) {
        if (stripos($line, 'Location:') === 0) {
            $location = trim(substr($line, 9));
            break;
        }
    }
    if ($location === '' || !kar_payment_complete_redirect_allowed($location, $config)) {
        return ['redirect' => $failed, 'status' => 303];
    }
    return ['redirect' => $location, 'status' => $status === 301 ? 301 : 302];
}

function kar_lock_message(int $retryAfterSeconds): string {
    $seconds = max(1, $retryAfterSeconds);
    if ($seconds >= 86400) {
        return 'Too many attempts. Please try again in 1 day.';
    }
    if ($seconds >= 3600) {
        return 'Too many attempts. Please try again in 1 hour.';
    }
    $minutes = max(1, (int) ceil($seconds / 60));
    return $minutes === 1
        ? 'Too many attempts. Please try again in 1 minute.'
        : 'Too many attempts. Please try again in ' . $minutes . ' minutes.';
}

/** @return array{status:int,error?:string,exists?:bool,locked?:bool,retryAfterSeconds?:int,lockStage?:int} */
function kar_validate_existing_vendor(array $config, string $email): array {
    $normalized = strtolower(trim($email));
    if ($normalized === '' || !filter_var($normalized, FILTER_VALIDATE_EMAIL)) {
        return ['status' => 400, 'error' => 'Check the information entered and try again.'];
    }
    $started = kar_post_payment_service($config, '/api/v1/payment-service/vendors/validate-existing-vendor', ['email' => $normalized]);
    if (!$started['configured']) {
        return ['status' => 503, 'error' => 'The service is currently unavailable. Please try again later.'];
    }
    $data = $started['data'];
    $paymentOk = $started['connected'] && $started['status'] >= 200 && $started['status'] < 300;
    if ($started['connected'] && $started['status'] === 400) {
        return ['status' => 400, 'error' => 'Check the information entered and try again.'];
    }
    if ($started['connected'] && ($started['status'] === 429 || (($data['locked'] ?? false) === true))) {
        $retry = (int) ($data['retryAfterSeconds'] ?? 0);
        return [
            'status' => 429,
            'error' => kar_lock_message($retry),
            'exists' => true,
            'locked' => true,
            'retryAfterSeconds' => $retry,
            'lockStage' => (int) ($data['lockStage'] ?? 0),
        ];
    }
    if ($paymentOk && ($data['exists'] ?? false) === true) {
        return [
            'status' => 409,
            'error' => 'This vendor is already registered.',
            'exists' => true,
            'locked' => false,
            'retryAfterSeconds' => 0,
            'lockStage' => (int) ($data['lockStage'] ?? 0),
        ];
    }
    $identity = kar_lookup_registered_vendor($config, $normalized);
    if (($identity['configured'] ?? false) && !($identity['available'] ?? false)) {
        return ['status' => 503, 'error' => 'The service is currently unavailable. Please try again later.'];
    }
    if (($identity['exists'] ?? false) === true) {
        $recorded = kar_post_payment_service($config, '/api/v1/payment-service/vendors/validate-existing-vendor', [
            'email' => $normalized,
            'confirmedExisting' => true,
        ]);
        $recordedData = $recorded['data'];
        if ($recorded['connected'] && ($recorded['status'] === 429 || (($recordedData['locked'] ?? false) === true))) {
            $retry = (int) ($recordedData['retryAfterSeconds'] ?? 0);
            return [
                'status' => 429,
                'error' => kar_lock_message($retry),
                'exists' => true,
                'locked' => true,
                'retryAfterSeconds' => $retry,
                'lockStage' => (int) ($recordedData['lockStage'] ?? 0),
            ];
        }
        return [
            'status' => 409,
            'error' => 'This vendor is already registered.',
            'exists' => true,
            'locked' => false,
            'retryAfterSeconds' => 0,
            'lockStage' => (int) ($recordedData['lockStage'] ?? 0),
        ];
    }
    if (!$paymentOk && !(($identity['configured'] ?? false) && ($identity['available'] ?? false))) {
        return ['status' => 503, 'error' => 'The service is currently unavailable. Please try again later.'];
    }
    return ['status' => 200, 'exists' => false, 'locked' => false, 'retryAfterSeconds' => 0, 'lockStage' => 0];
}