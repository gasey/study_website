"""Isolated safety checks for the bounded SSH intake. Never opens a database."""
import copy
import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('owner_ssh', ROOT / 'scripts/current-affairs-owner-ssh.py')
operator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(operator)
PACKET = ROOT / 'reports/current-affairs-update-v2-20261205'
MANIFEST = json.loads((PACKET / 'operator-manifest.json').read_text())


class PacketChecks(unittest.TestCase):
    def packet(self, manifest=None, changed=None):
        def read(path):
            if path.name == 'operator-manifest.json':
                return json.dumps(manifest or MANIFEST).encode()
            if path.name == changed:
                return b'{}'
            return path.read_bytes()
        with patch.object(operator, 'protected_file', side_effect=read):
            return operator.load_packet(PACKET)

    def test_exact_reviewed_packet(self):
        manifest, payloads = self.packet()
        self.assertEqual(len(payloads), 5)
        self.assertEqual(manifest['owner_email'], operator.OWNER_EMAIL)

    def test_publication_cannot_be_added(self):
        manifest = copy.deepcopy(MANIFEST)
        manifest['operations'][0][0] = 'publish'
        with self.assertRaisesRegex(ValueError, 'five reviewed'):
            self.packet(manifest)

    def test_owner_cannot_be_substituted(self):
        manifest = copy.deepcopy(MANIFEST)
        manifest['owner_email'] = 'another@example.org'
        with self.assertRaisesRegex(ValueError, 'owner binding'):
            self.packet(manifest)

    def test_payload_drift_is_rejected(self):
        with self.assertRaisesRegex(ValueError, 'payload changed'):
            self.packet(changed='talash-replacement.json')

    def test_missing_runtime_guards_are_rejected(self):
        with self.assertRaisesRegex(ValueError, 'complete application'):
            operator.validate_runtime_sources({'runtime_sources': {}})

    def test_unprivileged_transport_is_rejected(self):
        with patch.object(operator.os, 'geteuid', return_value=1000):
            with self.assertRaisesRegex(ValueError, 'root SSH'):
                operator.runtime_environment()

    def test_unprotected_packet_is_rejected(self):
        path = SimpleNamespace(lstat=lambda: SimpleNamespace(st_mode=0o100644, st_uid=0))
        with self.assertRaisesRegex(ValueError, 'root-owned'):
            operator.protected_file(path)


class OwnerChecks(unittest.IsolatedAsyncioTestCase):
    async def guard(self, connection=None, closed=False, factor=False, exempt=True, permitted=True):
        from fastapi import HTTPException
        cur = SimpleNamespace(execute=AsyncMock(), fetchone=AsyncMock(side_effect=[
            connection or {'role': 'mpsc', 'database': 'mpsc'},
            {'id': 'owner-fixture', 'closed_at': 'closed' if closed else None},
            {'enabled_at': 'enabled' if factor else None},
        ]))
        role = AsyncMock(side_effect=None if permitted else HTTPException(403, 'role revoked'))
        with patch('app.services.mfa.staff_exempt', return_value=exempt), patch('app.services.review_identity.require_role', role):
            return await operator.owner_guard(cur)

    async def test_exact_open_exempt_owner(self):
        self.assertEqual(await self.guard(), 'owner-fixture')

    async def test_database_owner_connection_rejected(self):
        with self.assertRaisesRegex(ValueError, 'ordinary production'):
            await self.guard(connection={'role': 'postgres', 'database': 'mpsc'})

    async def test_closed_owner_rejected(self):
        with self.assertRaisesRegex(ValueError, 'closed'):
            await self.guard(closed=True)

    async def test_nonexempt_owner_rejected(self):
        with self.assertRaisesRegex(ValueError, 'MFA flow'):
            await self.guard(exempt=False)

    async def test_enrolled_factor_never_bypassed(self):
        with self.assertRaisesRegex(ValueError, 'authenticator'):
            await self.guard(factor=True)

    async def test_revoked_owner_role_rejected(self):
        from fastapi import HTTPException
        with self.assertRaises(HTTPException):
            await self.guard(permitted=False)


if __name__ == '__main__':
    unittest.main()
