<?php

namespace App\Documents;

use App\Models\Document;
use Illuminate\Support\Facades\File;

/** Makes the files the user takes away. The images are drawn from the PDF, so every format shows the same page. */
final class Exporter
{
    public function __construct(private readonly Toolbox $tools) {}

    /**
     * @param  string  $format  pdf, html, png or jpg
     * @param  int|null  $page  one page of an image export; without it several pages come as a zip file
     * @return array{path: string, name: string}
     */
    public function export(Document $doc, string $format, int $dpi, ?int $page): array
    {
        $model = json_decode($doc->model, true);
        if ($format === 'html') {
            return ['path' => $this->render($doc, $model, 'html'), 'name' => "{$doc->title}.html"];
        }
        $count = count($model['pages']);
        if ($page !== null) {
            $model['pages'] = [$model['pages'][$page - 1] ?? abort(422, 'page_missing')];
        }
        $pdf = $this->render($doc, $model, 'pdf');
        if ($format === 'pdf') {
            return ['path' => $pdf, 'name' => "{$doc->title}.pdf"];
        }
        $type = count($model['pages']) === 1 ? $format : 'zip';
        $out = $this->temporary($doc, $type);
        try {
            $this->tools->python('pdf_images.py', [$pdf, $out, $format, (string) $dpi]);
        } finally {
            File::delete($pdf);
        }

        return ['path' => $out, 'name' => $doc->title.($page !== null && $count > 1 ? "-$page" : '').".$type"];
    }

    /**
     * One page that lists what was changed since the original was read.
     *
     * @return array{path: string, name: string}
     */
    public function summary(Document $doc, string $locale): array
    {
        $raw = $this->temporary($doc, 'pdf');
        $final = $this->temporary($doc, 'pdf');
        try {
            $this->tools->node('summary.mjs', [
                'title' => $doc->title, 'locale' => $locale, 'fileHash' => $doc->file_hash, 'fromTemplate' => $doc->from_template,
                'created' => $doc->created_at->toIso8601String(), 'timeZone' => self::timeZone(), 'out' => $raw,
            ] + ChangeLog::of($doc));
            $this->tools->python('pdf_text.py', [$raw, $final, $doc->title]);
        } finally {
            File::delete($raw);
        }

        return ['path' => $final, 'name' => $doc->title.($locale === 'ar' ? ' - ملخص التغييرات' : ' - changes').'.pdf'];
    }

    /** @param array<string, mixed> $model */
    private function render(Document $doc, array $model, string $format): string
    {
        $assets = [];
        foreach (Assets::of($model['pages']) as $hash) {
            $assets[$hash] = $doc->assetFile(substr($hash, 7)) ?? abort(500, 'helper_failed');
        }
        $raw = $this->temporary($doc, $format);
        $this->tools->node('export.mjs', ['document' => $model, 'assets' => (object) $assets, 'format' => $format, 'out' => $raw]);
        if ($format !== 'pdf') {
            return $raw;
        }
        $final = $this->temporary($doc, 'pdf');
        try {
            $this->tools->python('pdf_text.py', [$raw, $final, $doc->title]);
        } finally {
            File::delete($raw);
        }

        return $final;
    }

    private function temporary(Document $doc, string $extension): string
    {
        return $doc->dir('export-'.bin2hex(random_bytes(4)).".$extension");
    }

    /** The clock of this computer: the summary is read by the person who sits at it. */
    private static function timeZone(): string
    {
        $link = @readlink('/etc/localtime');

        return $link !== false && preg_match('~zoneinfo/(?:posix/)?(.+)$~', $link, $m) === 1 ? $m[1] : config('app.timezone');
    }
}
