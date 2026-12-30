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
        $word = preg_replace('/^%(\d+(?:[.,]\d+)?)$/u', '$1%', $word) ?? $word;
        $word = preg_replace('/^(\d+)\+$/u', '+$1', $word) ?? $word;

        return preg_replace('/(?<=.)[:،,;.]+$/u', '', str_replace('ـ', '', $word)) ?? $word;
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
