<?php
declare(strict_types=1);

function kar_listed_markets(): array {
    static $set = null;
    if ($set === null) {
        $set = array_flip(explode(' ', 'AD AL AT AX BA BE BG BY CH CY CZ DE DK EE ES FI FO FR GB GG GI GR HR HU IE IM IS IT JE LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS RU SE SI SJ SK SM TR UA VA XK US AU NZ'));
    }
    return $set;
}

function kar_country_codes(): array {
    static $set = null;
    if ($set === null) {
        $codes = 'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW XK';
        $set = array_flip(preg_split('/\s+/', trim($codes)));
    }
    return $set;
}

function kar_is_country(string $code): bool {
    return isset(kar_country_codes()[$code]);
}

function kar_market_index(string $country): int {
    if (!kar_is_country($country)) {
        throw InvalidArgumentException('Unsupported country.');
    }
    if ($country === 'LK') {
        return 0;
    }
    return isset(kar_listed_markets()[$country]) ? 1 : 2;
}

/** @return array<string, mixed> */
function kar_calculate_price(string $plan, int $users, string $country, bool $discountVerified): array {
    $rules = [
        'Starter' => ['base' => 2500, 'included' => 1, 'discount' => 1000, 'extra' => [1500, 6500, 3500]],
        'Growth' => ['base' => 6000, 'included' => 10, 'discount' => 2500, 'extra' => [350, 1300, 650]],
        'Enterprise' => ['base' => 10000, 'included' => 20, 'discount' => 3500, 'extra' => [217, 967, 317]],
    ];
    if (!isset($rules[$plan]) || $users < 1 || $users > 10000) {
        throw InvalidArgumentException('Invalid selection.');
    }
    $p = $rules[$plan];
    $extraUsers = max(0, $users - $p['included']);
    $extraRate = $p['extra'][kar_market_index($country)];
    $discount = $discountVerified ? $p['discount'] : 0;
    $monthlyTotalCents = $p['base'] - $discount + $extraUsers * $extraRate;
    return [
        'baseCents' => $p['base'],
        'includedUsers' => $p['included'],
        'extraUsers' => $extraUsers,
        'extraRateCents' => $extraRate,
        'discountCents' => $discount,
        'monthlyTotalCents' => $monthlyTotalCents,
        'verificationFeeCents' => 15,
    ];
}