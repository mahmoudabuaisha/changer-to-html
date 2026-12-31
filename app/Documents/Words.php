<?php

namespace App\Documents;

/** Comparing words between readings. */
final class Words
{
    /** @return list<string> */
    public static function split(string $text): array
    {
        return preg_split('/\s+/u', trim($text), -1, PREG_SPLIT_NO_EMPTY) ?: [];
    }

    /** Ignores only punctuation that never changes a value. */
    public static function key(string $word): string
    {
        $word = preg_replace('/^[%٪](\d+(?:[.,٫]\d+)?)$/u', '$1%', $word) ?? $word;
        // Eastern digits: the same mark or digit under another code, as the engines mix them.
        $word = strtr($word, ['۰' => '٠', '۱' => '١', '۲' => '٢', '۳' => '٣', '۷' => '٧', '۸' => '٨', '۹' => '٩']);
        $word = preg_replace('/(?<=[٠-٩])[،,٫](?=[٠-٩])/u', '٫', $word) ?? $word;
        $word = preg_replace('/(?<=[٠-٩])٬(?=[٠-٩]{3}(?![٠-٩]))/u', '', $word) ?? $word; // grouping never changes the value
        $word = preg_replace('/^(\d+)\+$/u', '+$1', $word) ?? $word;

        return preg_replace('/(?<=.)[:،,;.]+$/u', '', strtr($word, ['ـ' => '', '٪' => '%'])) ?? $word;
    }

    public static function hasArabic(string $s): bool
    {
        return preg_match('/[\x{0620}-\x{064A}\x{0671}-\x{06D3}]/u', $s) === 1;
    }

    public static function hasLatin(string $s): bool
    {
        return preg_match('/[A-Za-z]/', $s) === 1;
    }

    public static function hasDigit(string $s): bool
    {
        return preg_match('/[\d\x{0660}-\x{0669}\x{06F0}-\x{06F9}]/u', $s) === 1;
    }
}
