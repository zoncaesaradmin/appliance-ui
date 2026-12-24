#!/usr/bin/env python3
"""Check the standalone server and React coverage against the reviewed baseline."""
import json
from pathlib import Path
import sys

from coverage_profile import objects, read_profile

ROOT = Path(__file__).resolve().parents[1]


def check_percent(actual, baseline, label):
    required = max(baseline['floor'], baseline['percent'] - 0.5)
    if actual is None or actual + 0.000001 < required:
        raise ValueError(f'{label}: {actual}% below {required:.2f}% (floor/0.5pp regression allowance)')


def check_go(report, baseline):
    tests = [json.loads(line) for line in (report / 'go-tests.jsonl').read_text().splitlines()]
    actions = {test['Action'] for test in tests if 'Test' in test}
    if 'pass' not in actions or actions & {'fail', 'skip'}:
        raise ValueError('Go tests failed, skipped, or empty')
    packages = [p['ImportPath'] for p in objects((report / 'go-packages.json').read_text())]
    measured = read_profile(report / 'go-coverage.out', packages)
    if set(measured) != set(baseline):
        raise ValueError(f'Go package inventory changed: missing={sorted(baseline.keys() - measured.keys())}, '
                         f'new={sorted(measured.keys() - baseline.keys())}')
    for package, limits in baseline.items():
        if limits['percent'] is None:
            if measured[package]['statements']:
                raise ValueError(f'{package}: newly measurable package requires a baseline')
        else:
            check_percent(measured[package]['percent'], limits, package)


def check_react(report, baseline, baseline_files):
    tests = json.loads((report / 'react-tests.json').read_text())
    if not tests['success'] or tests['numFailedTests'] or tests['numPendingTests'] or not tests['numPassedTests']:
        raise ValueError('React tests failed, skipped, or empty')
    raw = json.loads((report / 'coverage-summary.json').read_text())
    measured = {key.removeprefix(str(ROOT) + '/'): value for key, value in raw.items()}
    files = measured.keys() - {'total'}
    source = {str(path.relative_to(ROOT)) for path in (ROOT / 'src').rglob('*')
              if path.suffix in {'.ts', '.tsx'} and not path.name.endswith(('.d.ts', '.test.ts', '.test.tsx'))
              and path.name != 'openapi-types.ts'}
    inventory = {'new_since_baseline': sorted(files - set(baseline_files)),
                 'removed_since_baseline': sorted(set(baseline_files) - files),
                 'unmeasured_source': sorted(source - files),
                 'unexpected_measured': sorted(files - source)}
    (report / 'react-inventory.json').write_text(json.dumps(inventory, indent=2) + '\n')
    if files != source:
        raise ValueError('React source/measurement inventory mismatch; see react-inventory.json')
    for path, metrics in baseline.items():
        for metric, limits in metrics.items():
            check_percent(measured[path][metric]['pct'], limits, f'React {path}/{metric}')


if __name__ == '__main__':
    report = Path(sys.argv[1])
    try:
        baseline = json.loads((ROOT / 'scripts/coverage-baseline.json').read_text())
        check_go(report, baseline['go'])
        check_react(report, baseline['react'], baseline['react_files'])
        print(f'Go and React coverage passed. Reports: {report}')
    except (ValueError, KeyError, OSError) as error:
        sys.exit(f'UI coverage failed: {error}. Reports: {report}')
