<?php
declare(strict_types=1);

require __DIR__ . '/../cpanel-upload/api/lib/google-oauth-route.php';

$raw = file_get_contents('php://stdin');
$input = json_decode((string) $raw, true);
if (!is_array($input)) {
    fwrite(STDERR, "invalid json\n");
    exit(1);
}
$fn = (string) ($input['fn'] ?? 'route');
unset($input['fn']);
if ($fn === 'acceptSignup') {
    echo json_encode(kar_google_accept_signup_create($input), JSON_UNESCAPED_SLASHES);
    exit;
}
if ($fn === 'splitContact') {
    echo json_encode(kar_google_split_contact((string) ($input[0] ?? $input['name'] ?? '')), JSON_UNESCAPED_SLASHES);
    exit;
}
echo json_encode(kar_google_post_auth_route($input), JSON_UNESCAPED_SLASHES);
