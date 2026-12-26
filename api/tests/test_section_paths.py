"""Unit tests for multi-section_paths SQL builder & route parameter validation."""
import pytest
from app.services.selector import collection_membership_subquery


def test_collection_membership_subquery_supports_section_paths():
    sql = collection_membership_subquery(
        "mizoram-recruitment",
        section_paths_param="section_paths",
    )
    assert "cs.path=ANY(%(section_paths)s)" in sql
    assert "ep.section_path=ANY(%(section_paths)s)" in sql


def test_collection_membership_subquery_single_section_path_unchanged():
    sql = collection_membership_subquery(
        "mizoram-recruitment",
        section_path_param="section_path",
    )
    assert "cs.path=%(section_path)s" in sql
    assert "ep.section_path=%(section_path)s" in sql
