<?php

namespace App\Documents;

use Opis\JsonSchema\Validator;

/** Every model is checked against docs/schema/document.schema.json before it is stored. */
final class ModelValidator
{
    public function isValid(string $json): bool
    {
        $data = json_decode($json);
        $schema = json_decode((string) file_get_contents(base_path('docs/schema/document.schema.json')));
        unset($schema->{'$id'});

        return is_object($data) && (new Validator)->validate($data, $schema)->isValid() && $this->idsAreUnique($data);
    }

    private function idsAreUnique(object $doc): bool
    {
        $ids = [];
        foreach ($doc->pages as $page) {
            foreach ($page->elements as $e) {
                $ids[] = $e->id;
                foreach ($e->body->lines ?? [] as $line) {
                    array_push($ids, ...array_column($line->tokens, 'id'));
                }
            }
        }

        return count($ids) === count(array_unique($ids));
    }
}
