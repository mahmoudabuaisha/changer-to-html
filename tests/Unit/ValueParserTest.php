<?php

namespace Tests\Unit;

use App\Documents\ValueParser;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

class ValueParserTest extends TestCase
{
    private const ILS = ['code' => 'ILS', 'minorDigits' => 2, 'display' => '₪'];

    private const JOD = ['code' => 'JOD', 'minorDigits' => 3, 'display' => 'JOD'];

    /** @return array<string, array{string, array<string, mixed>|null, int, string}> */
    public static function amounts(): array
    {
        return [
            'plain' => ['222.00', self::ILS, 22200, 'ILS'],
            'grouped' => ['1,947.00', self::ILS, 194700, 'ILS'],
            'negative before' => ['-47.00', self::ILS, -4700, 'ILS'],
            'negative after' => ['47.00-', self::ILS, -4700, 'ILS'],
            'parentheses' => ['(47.00)', self::ILS, -4700, 'ILS'],
            'three decimals in dinars' => ['1,023.700', self::JOD, 1023700, 'JOD'],
            'arabic digits' => ['١٬٢٣٤٫٥٠', self::ILS, 123450, 'ILS'],
            'european' => ['1.234,50', self::ILS, 123450, 'ILS'],
            'sign on the token wins' => ['$12.50', self::ILS, 1250, 'USD'],
            'whole amount with a sign' => ['1,000₪', null, 100000, 'ILS'],
        ];
    }

    /** @param array<string, mixed>|null $currency */
    #[DataProvider('amounts')]
    public function test_money_is_exact_minor_units(string $text, ?array $currency, int $minor, string $code): void
    {
        [$kind, $value] = ValueParser::parse($text, $currency);
        $this->assertSame('money', $kind);
        $this->assertSame($minor, $value['amountMinor']);
        $this->assertSame($code, $value['currency']);
    }

    /** The editor parses typed text in TypeScript, so both parsers are held to one list. */
    public function test_shared_list(): void
    {
        $minor = ['ILS' => 2, 'JOD' => 3];
        foreach (json_decode((string) file_get_contents(__DIR__.'/../fixtures/values.json'), true) as $v) {
            $currency = $v['currency'] ? ['code' => $v['currency'], 'minorDigits' => $minor[$v['currency']], 'display' => $v['currency']] : null;
            $this->assertEquals([$v['kind'], $v['value']], ValueParser::parse($v['text'], $currency), "{$v['text']} in {$v['currency']}");
        }
    }

    public function test_an_amount_without_a_known_currency_stays_a_number(): void
    {
        $this->assertSame('number', ValueParser::parse('222.00', null)[0]);
        $this->assertNull(ValueParser::currency('دينار 5 دولار'), 'two currencies on a page are not guessed');
    }

    public function test_unclear_grouping_is_not_interpreted(): void
    {
        $this->assertNotContains(ValueParser::parse('12,34,56', self::ILS)[0], ['money', 'number']);
    }

    public function test_dates(): void
    {
        $this->assertSame('2026-03-17', ValueParser::parse('17/03/2026', null)[1]['iso']);
        $this->assertSame('2026-03-17', ValueParser::parse('17 March 2026', null)[1]['iso']);
        $this->assertSame('2026-03-17', ValueParser::parse('١٧/٠٣/٢٠٢٦', null)[1]['iso']);
        $this->assertSame('2026-05-05', ValueParser::parse('05/05/2026', null)[1]['iso'], 'both readings are the same day');

        $ambiguous = ValueParser::parse('03/04/2026', null)[1];
        $this->assertNull($ambiguous['iso']);
        $this->assertSame(['2026-04-03', '2026-03-04'], $ambiguous['candidates']);

        $impossible = ValueParser::parse('31/02/2026', null)[1];
        $this->assertNull($impossible['iso']);
        $this->assertSame([], $impossible['candidates']);
    }

    public function test_other_kinds(): void
    {
        foreach (['INV-2026-0147' => 'code', '+970 59-123-4567' => 'code', 'a@b.example' => 'code', '16%' => 'percent', '12' => 'number', 'فاتورة' => 'word', ':' => 'symbol', '[؟]' => 'placeholder'] as $text => $kind) {
            $this->assertSame($kind, ValueParser::parse((string) $text, self::ILS)[0], (string) $text);
        }
    }
}
