"""College sync module: CDC HITAM integration and the post-submit outbox.

Owns bulk_test_submissions and submission_outbox.

Other modules must import only the names listed in PUBLIC, from this package
(for example `from modules.college_sync import dispatch_to_cdc_hitam_sync`), never from its submodules.
Names resolve lazily on each access, so this package never causes an import
cycle and a test that patches the submodule is seen by every caller.
"""
from importlib import import_module

PUBLIC = {
    "dispatch_to_cdc_hitam_sync": ("cdc", "dispatch_to_cdc_hitam_sync"),
    "save_to_bulk_test_table": ("cdc", "save_to_bulk_test_table"),
    "fetch_submission": ("cdc", "_fetch_submission_from_sources"),
    "determine_placement_tier": ("cdc", "determine_placement_tier"),
    "calculate_topic_mastery": ("cdc", "calculate_topic_mastery"),
    "enqueue_post_submit_events": ("outbox", "enqueue_post_submit_events"),
    "reconcile_pending_outbox": ("outbox", "reconcile_pending_outbox"),
    "get_outbox_summary": ("outbox", "get_outbox_summary"),
}

__all__ = sorted(PUBLIC)


def __getattr__(name):
    try:
        submodule, attribute = PUBLIC[name]
    except KeyError:
        raise AttributeError(f"module {__name__!r} has no public attribute {name!r}") from None
    return getattr(import_module(f"{__name__}.{submodule}"), attribute)
