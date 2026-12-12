"""Single-request worker. No privileged job files, runtime credentials or callbacks."""
import json
import sys
import traceback

request = json.loads(sys.stdin.buffer.read())
filename = request.get('path') or '<inline>'
source = ''
try:
    if request.get('path'):
        with open(filename, 'rb') as stream:
            data = stream.read(request['limit'] + 1)
        if len(data) > request['limit']:
            raise ValueError('script exceeds size limit')
        source = data.decode('utf-8-sig')
    else:
        source = request['code']
    namespace = {'__name__': '__main__', '__file__': filename, 'emit': print}
    exec(compile(source, filename, 'exec'), namespace)
    print('\nVB_RESULT:' + json.dumps(namespace.get('result'), default=str, allow_nan=False))
except BaseException as exc:
    line = getattr(exc, 'lineno', None)
    for frame, number in traceback.walk_tb(exc.__traceback__):
        if frame.f_code.co_filename == filename:
            line = number
    rows = source.splitlines()
    if line and 0 < line <= len(rows):
        print(f'{filename}:{line}: {rows[line - 1].strip()[:500]}', file=sys.stderr)
    traceback.print_exc()
    sys.exit(1)
