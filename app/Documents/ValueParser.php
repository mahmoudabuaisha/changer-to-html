<?php

namespace App\Documents;

/** Turns written amounts, numbers, percentages and dates into exact values. Integer arithmetic only. */
final class ValueParser
{
    public const MINOR_DIGITS = ['ILS' => 2, 'USD' => 2, 'EUR' => 2, 'GBP' => 2, 'JOD' => 3, 'KWD' => 3, 'BHD' => 3, 'OMR' => 3, 'SAR' => 2, 'AED' => 2, 'EGP' => 2, 'QAR' => 2, 'JPY' => 0];

    private const SIGNS = ['₪' => 'ILS', '$' => 'USD', '€' => 'EUR', '£' => 'GBP'];

    private const NAMES = ['ILS' => '/شيكل|شيقل|شواكل|شواقل|\bNIS\b|\bILS\b|₪/u', 'JOD' => '/دينار|دنانير|\bJOD\b/u', 'USD' => '/دولار|\bUSD\b|\$/u', 'EUR' => '/يورو|\bEUR\b|€/u', 'GBP' => '/\bGBP\b|£/u', 'SAR' => '/ريال|\bSAR\b/u'];

    private const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

    /** @return array{code: string, minorDigits: int, display: string}|null null when the page shows none, or more than one */
    public static function currency(string $text, ?string $hint = null): ?array
    {
        $found = [];
        foreach (self::NAMES as $code => $pattern) {
            if (preg_match($pattern, $text, $m)) {
                $found[$code] = $m[0];
            }
        }
        if (count($found) !== 1) {
            $found = $hint !== null && isset(self::MINOR_DIGITS[$hint]) ? [$hint => $found[$hint] ?? $hint] : [];
        }
        $code = array_key_first($found);

        return $code === null ? null : ['code' => $code, 'minorDigits' => self::MINOR_DIGITS[$code], 'display' => $found[$code]];
    }

    /**
     * @param  array{code: string, minorDigits: int, display: string}|null  $currency
     * @return array{string, array<string, mixed>|null} token kind and value
     */
    public static function parse(string $text, ?array $currency): array
    {
        if ($text === '[؟]') {
            return ['placeholder', null];
        }
        if ($date = self::date($text)) {
            return ['date', $date];
        }
        $plain = strtr($text, self::digitMap());
        if (preg_match('/^[A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30}$/', $plain)) {
            $iban = str_replace(' ', '', $plain);

            return ['code', ['checksum' => self::ibanIsValid($iban) ? 'valid' : 'invalid'] + self::code($iban)];
        }
        if (preg_match('/^(\+?\d[\d\- ]{6,}\d)$/', $plain) && preg_match('/[+\-]/', $plain)) {
            return ['code', self::code(str_replace(' ', '', $plain))];
        }
        if ($number = self::number($text, $plain, $currency)) {
            return $number;
        }
        if (preg_match('/@.+\./', $plain) || (preg_match('/\d/', $plain) && preg_match('/^[A-Za-z0-9\-_\/.#]+$/', $plain))) {
            return ['code', self::code($plain)];
        }

        return [preg_match('/^[\p{P}\p{S}]+$/u', $text) ? 'symbol' : 'word', null];
    }

    /** ISO 13616: the first four characters move to the end, letters become numbers, and the remainder of 97 is 1. */
    private static function ibanIsValid(string $code): bool
    {
        $r = 0;
        foreach (str_split(substr($code, 4).substr($code, 0, 4)) as $c) {
            foreach (str_split(ctype_alpha($c) ? (string) (ord($c) - 55) : $c) as $d) {
                $r = ($r * 10 + (int) $d) % 97;
            }
        }

        return $r === 1;
    }

    /** @return array<string, mixed> */
    private static function code(string $v): array
    {
        return ['type' => 'code', 'normalized' => $v, 'checksum' => 'not_applicable'];
    }

    /**
     * @param  array{code: string, minorDigits: int, display: string}|null  $currency
     * @return array{string, array<string, mixed>|null}|null
     */
    private static function number(string $text, string $plain, ?array $currency): ?array
    {
        if (! preg_match('/^(?<open>\()?(?<neg>-)?(?<before>[₪$€£%٪])?(?<sp>\s?)(?<neg2>-)?(?<num>\d+(?:[.,٬٫\']\d+)*)(?<after>[₪$€£%٪])?(?<neg3>-)?(?<close>\))?$/u', $plain, $m)) {
            return null;
        }
        $m += ['after' => '', 'neg3' => '', 'close' => ''];
        $unit = $m['before'] ?: $m['after'];
        $percent = in_array($unit, ['%', '٪'], true);
        $code = self::SIGNS[$unit] ?? null;
        $digits = self::MINOR_DIGITS[$code] ?? $currency['minorDigits'] ?? 2;

        // The last separator is decimal unless it repeats, or it can only be a thousands mark.
        preg_match_all('/[.,٬٫\']/u', $m['num'], $seps);
        $seps = $seps[0];
        $last = end($seps) ?: '';
        $parts = preg_split('/[.,٬٫\']/u', $m['num']);
        $tail = strlen((string) end($parts));
        $decimal = $last !== '' && ! in_array($last, ['٬', "'"], true) && count(array_keys($seps, $last, true)) === 1
            && ($last === '٫' || $percent || count(array_unique($seps)) > 1 || $tail !== 3 || $digits === 3);
        $fraction = $decimal ? array_pop($parts) : '';
        foreach (array_slice($parts, 1) as $g) {
            if (strlen($g) !== 3) {
                return null; // 1.2.3 or 12,34,56 is not a number we may interpret
            }
        }
        $all = ltrim(implode('', $parts).$fraction, '0');
        if (strlen($all) > 15) {
            return ['code', self::code($plain)];
        }
        $negative = $m['neg'] || $m['neg2'] || $m['neg3'] || ($m['open'] && $m['close']);
        $unscaled = (int) ($all ?: 0) * ($negative ? -1 : 1);
        $format = [
            'digits' => preg_match('/[٠-٩]/u', $text) ? 'arabic_indic' : (preg_match('/[۰-۹]/u', $text) ? 'extended_arabic_indic' : 'latin'),
            'decimalSeparator' => $decimal && in_array($last, ['.', ',', '٫'], true) ? $last : '.',
            'groupSeparator' => count($parts) > 1 ? $seps[0] : '',
            'fractionDigits' => strlen($fraction),
            'negative' => $m['open'] ? 'parentheses' : ($m['neg3'] ? 'minus_after' : 'minus_before'),
            'unitPosition' => $m['before'] ? 'before' : ($m['after'] ? 'after' : 'none'),
            'unitSpace' => $m['sp'] !== '',
        ];
        if ($percent) {
            return ['percent', ['type' => 'percent', 'decimal' => ['unscaled' => $unscaled, 'scale' => strlen($fraction)], 'format' => $format]];
        }
        $code ??= $currency['code'] ?? null;
        if ($code !== null && ($unit !== '' || ($decimal && strlen($fraction) >= $digits && $digits > 0))) {
            return ['money', ['type' => 'money', 'amountMinor' => $unscaled * 10 ** max(0, $digits - strlen($fraction)), 'extraDigits' => max(0, strlen($fraction) - $digits), 'currency' => $code, 'format' => $format]];
        }

        return ['number', ['type' => 'number', 'decimal' => ['unscaled' => $unscaled, 'scale' => strlen($fraction)], 'format' => $format]];
    }

    /** @return array<string, mixed>|null */
    private static function date(string $text): ?array
    {
        $plain = strtr($text, self::digitMap());
        $make = fn (?string $iso, array $candidates, string $pattern, string $months = 'none'): array => ['type' => 'date', 'iso' => $iso, 'candidates' => $candidates, 'displayPattern' => $pattern, 'digits' => $plain === $text ? 'latin' : 'arabic_indic', 'monthNames' => $months];
        $iso = fn (int $y, int $m, int $d): ?string => checkdate($m, $d, $y) ? sprintf('%04d-%02d-%02d', $y, $m, $d) : null;

        if (preg_match('/^(\d{4})([\/.\-])(\d{1,2})\2(\d{1,2})$/', $plain, $m)) {
            return $make($iso((int) $m[1], (int) $m[3], (int) $m[4]), [], "yyyy{$m[2]}".str_repeat('M', strlen($m[3])).$m[2].str_repeat('d', strlen($m[4])));
        }
        if (preg_match('/^(\d{1,2})([\/.\-])(\d{1,2})\2(\d{4})$/', $plain, $m)) {
            [$a, $b, $y] = [(int) $m[1], (int) $m[3], (int) $m[4]];
            $dmy = str_repeat('d', strlen($m[1])).$m[2].str_repeat('M', strlen($m[3]))."{$m[2]}yyyy";
            $candidates = array_values(array_unique(array_filter([$iso($y, $b, $a), $iso($y, $a, $b)])));
            if (count($candidates) === 1) {
                return $make($candidates[0], [], $b <= 12 ? $dmy : strtr($dmy, 'dM', 'Md'));
            }

            return $make(null, $candidates, $dmy); // ambiguous, or impossible when there are no candidates
        }
        if (preg_match('/^(\d{1,2}) ([A-Za-z]+) (\d{4})$/', $plain, $m) && ($i = array_search(strtolower($m[2]), self::MONTHS, true)) !== false) {
            return $make($iso((int) $m[3], $i + 1, (int) $m[1]), [], str_repeat('d', strlen($m[1])).' MMMM yyyy', 'en');
        }

        return null;
    }

    /** @return array<string, string> */
    private static function digitMap(): array
    {
        static $map = null;

        return $map ??= array_combine([...mb_str_split('٠١٢٣٤٥٦٧٨٩'), ...mb_str_split('۰۱۲۳۴۵۶۷۸۹')], [...range('0', '9'), ...range('0', '9')]);
    }
}
