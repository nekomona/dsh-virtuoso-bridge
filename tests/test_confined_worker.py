import io
import json
from pathlib import Path
import runpy
import sys
import unittest
from unittest.mock import patch

WORKER = Path(__file__).resolve().parents[1] / 'runtime' / 'vb_confined.py'


class WorkerTest(unittest.TestCase):
    def invoke(self, **request):
        data = json.dumps(dict(limit=1000000, **request)).encode()
        with patch.object(sys, 'stdin', io.TextIOWrapper(io.BytesIO(data))), \
                patch.object(sys, 'stdout', io.StringIO()) as out, \
                patch.object(sys, 'stderr', io.StringIO()) as err:
            try:
                runpy.run_path(str(WORKER))
            except SystemExit as exc:
                self.assertEqual(exc.code, 1)
                return err.getvalue()
            return out.getvalue()

    def test_inline(self):
        text = self.invoke(code='def check():\n    raise PermissionError(13, "Permission denied")\ncheck()')
        self.assertIn('<inline>:2: raise PermissionError', text)

    def test_file(self):
        script = Path(__file__).parent / 'fixtures' / 'confined-denial.py'
        self.assertIn('confined-denial.py:2: raise OSError', self.invoke(path=str(script)))

    def test_success(self):
        self.assertIn('VB_RESULT:42', self.invoke(code='result = 42'))


if __name__ == '__main__':
    unittest.main()
