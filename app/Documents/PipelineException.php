<?php

namespace App\Documents;

use RuntimeException;

/** The message is a machine code shown to the user through the UI's translations. It never holds document content. */
class PipelineException extends RuntimeException {}
