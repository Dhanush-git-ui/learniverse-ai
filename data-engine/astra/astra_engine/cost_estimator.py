"""Dry-run cost estimator and usage ledger calculator for Astra Commercial API v1."""
from __future__ import annotations

from typing import Any

from astra_engine.config import CommercialPricing
from astra_engine.database import StagingDatabase

# Verified Phase 1 consumer website sidebar counts (NOT guaranteed 1:1 Commercial API counts)
PHASE1_CONSUMER_PROXIES = {
    "study_questions_total": 701 + 873 + 170 + 160 + 135 + 130 + 113 + 100 + 58 + 49 + 17,  # 2,506
    "hiring_companies_with_sheets_and_campus": 149 + 28,  # 177 proxy (1,384 hiring companies total discovered)
    "jobs_and_internships_active": 4033 + 820,  # 4,853
}


def paise_to_inr(paise: int) -> float:
    return round(paise / 100.0, 2)


def _compute_cost_block(pricing: CommercialPricing, dataset: str, count: int) -> dict[str, Any]:
    rate = pricing.rate_for_dataset(dataset)
    base_paise = max(0, count) * rate
    return {
        "dataset": dataset,
        "estimated_records": max(0, count),
        "rate_paise_per_record": rate,
        "rate_inr_per_record": paise_to_inr(rate),
        "base_cost_paise": base_paise,
        "base_cost_inr": paise_to_inr(base_paise),
    }


def estimate_production_costs(
    pricing: CommercialPricing,
    db: StagingDatabase | None = None,
    *,
    study_count: int = PHASE1_CONSUMER_PROXIES["study_questions_total"],
    hiring_count: int = PHASE1_CONSUMER_PROXIES["hiring_companies_with_sheets_and_campus"],
    jobs_count: int = PHASE1_CONSUMER_PROXIES["jobs_and_internships_active"],
    syncs_per_month: float = 10.0,  # 720h / 72h = 10 cycles/month
) -> dict[str, Any]:
    """
    Calculate dry-run projected production costs strictly from verified pricing constants.
    Returns transparent figures ex-GST and incl. 18% GST plus call-cap warnings.
    """
    study_block = _compute_cost_block(pricing, "study", study_count)
    hiring_block = _compute_cost_block(pricing, "hiring", hiring_count)

    # Month 1 initial full educational import (1x) + 72h job syncs (~10x/month without incremental updatedSince)
    jobs_per_cycle_paise = max(0, jobs_count) * pricing.jobs_paise
    jobs_monthly_full_sync_calls = int(round(max(0, jobs_count) * syncs_per_month))
    jobs_monthly_full_sync_paise = int(round(jobs_per_cycle_paise * syncs_per_month))

    # Month 1 total usage before monthly allowance
    month1_usage_paise = (
        study_block["base_cost_paise"]
        + hiring_block["base_cost_paise"]
        + jobs_monthly_full_sync_paise
    )
    month1_calls = study_count + hiring_count + jobs_monthly_full_sync_calls

    # Ongoing monthly usage (Month 2+, assuming no repeat study import, jobs full traversal every 72h)
    ongoing_monthly_usage_paise = jobs_monthly_full_sync_paise
    ongoing_monthly_calls = jobs_monthly_full_sync_calls

    def _billing_breakdown(usage_paise: int, calls: int, monthly_plan: bool = True) -> dict[str, Any]:
        sub_paise = pricing.monthly_fee_paise if monthly_plan else pricing.quarterly_fee_paise
        allowance_paise = pricing.monthly_allowance_paise if monthly_plan else pricing.monthly_allowance_paise * 3
        overage_paise = max(0, usage_paise - allowance_paise)
        subtotal_ex_gst_paise = sub_paise + overage_paise
        total_incl_gst_paise = pricing.with_gst_paise(subtotal_ex_gst_paise)
        return {
            "subscription_fee_ex_gst_inr": paise_to_inr(sub_paise),
            "included_allowance_inr": paise_to_inr(allowance_paise),
            "gross_api_usage_ex_gst_inr": paise_to_inr(usage_paise),
            "net_usage_overage_ex_gst_inr": paise_to_inr(overage_paise),
            "subtotal_ex_gst_inr": paise_to_inr(subtotal_ex_gst_paise),
            "gst_percent": pricing.gst_percent,
            "total_incl_gst_inr": paise_to_inr(total_incl_gst_paise),
            "estimated_post_calls": calls,
            "monthly_call_cap": pricing.default_monthly_call_cap,
            "exceeds_default_50k_call_cap": calls > pricing.default_monthly_call_cap,
        }

    staging_usage = db.get_usage_summary() if db else None

    return {
        "pricing_source": "https://datasets.useastra.in/ (verified JS bundle constants)",
        "counts_disclaimer": (
            "Live production Commercial API counts are UNKNOWN because /api/commercial/v1/*/discovery "
            "currently returns HTTP 503. Numbers below use Phase 1 consumer inventory counts as upper/reference proxies."
        ),
        "verified_unit_rates_ex_gst": {
            "monthly_subscription_inr": paise_to_inr(pricing.monthly_fee_paise),
            "quarterly_subscription_inr": paise_to_inr(pricing.quarterly_fee_paise),
            "included_monthly_allowance_inr": paise_to_inr(pricing.monthly_allowance_paise),
            "jobs_per_record_inr": paise_to_inr(pricing.jobs_paise),
            "study_per_record_inr": paise_to_inr(pricing.study_paise),
            "hiring_per_record_inr": paise_to_inr(pricing.hiring_paise),
            "minimum_wallet_recharge_inr": paise_to_inr(pricing.minimum_recharge_paise),
            "gst_percent": pricing.gst_percent,
            "default_monthly_call_cap": pricing.default_monthly_call_cap,
        },
        "one_time_educational_estimates_ex_gst": {
            "study": study_block,
            "hiring": hiring_block,
            "combined_base_inr": paise_to_inr(study_block["base_cost_paise"] + hiring_block["base_cost_paise"]),
        },
        "jobs_72h_sync_estimates_ex_gst": {
            "records_per_full_cycle": jobs_count,
            "sync_cycles_per_month": syncs_per_month,
            "cost_per_full_cycle_inr": paise_to_inr(jobs_per_cycle_paise),
            "monthly_cost_full_traversal_inr": paise_to_inr(jobs_monthly_full_sync_paise),
            "monthly_post_calls_full_traversal": jobs_monthly_full_sync_calls,
        },
        "month_1_projection_monthly_plan": _billing_breakdown(month1_usage_paise, month1_calls, monthly_plan=True),
        "ongoing_monthly_projection_monthly_plan": _billing_breakdown(
            ongoing_monthly_usage_paise, ongoing_monthly_calls, monthly_plan=True
        ),
        "recorded_staging_usage": staging_usage,
        "assumptions_and_unknowns": [
            "Live production /api/commercial/v1/*/discovery currently returns 503 ('Commercial APIs are not available yet.').",
            "No 'updatedSince' or date-cursor parameter is documented on POST /api/commercial/v1/jobs; incremental sync must traverse active records (~1 POST per record) unless Astra enables an incremental filter.",
            "Every POST delivery returns strictly 1 record; a single unfiltered traversal is capped at 10,000 matches (400 too_many_matches).",
            "Actual Commercial /study unit count may differ significantly from website problem count if packs group problems or exclude subsets.",
            "Unused ₹2,500 monthly allowance expires at the end of the billing cycle; overages require prepaid wallet recharge (min ₹50).",
        ],
    }
