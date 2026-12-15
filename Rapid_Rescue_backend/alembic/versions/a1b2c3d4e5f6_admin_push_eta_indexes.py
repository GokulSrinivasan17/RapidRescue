"""add admin fleet, push tokens, eta logs, and telemetry indexes

Revision ID: a1b2c3d4e5f6
Revises: 9c0d1e2f3a4b
Create Date: 2026-12-15 18:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


revision: str = "a1b2c3d4e5f6"
down_revision: Union[str, Sequence[str], None] = "9c0d1e2f3a4b"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "ambulances",
        sa.Column("availability_status", sa.String(length=50), nullable=False, server_default="AVAILABLE"),
    )

    op.create_index(
        "ix_driver_locations_driver_recorded",
        "driver_locations",
        ["driver_id", "recorded_at"],
        unique=False,
    )
    op.create_index(
        "ix_emergencies_status_created",
        "emergencies",
        ["status", "created_at"],
        unique=False,
    )

    op.create_table(
        "device_push_tokens",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("user_id", sa.String(length=255), nullable=False),
        sa.Column("role", sa.String(length=50), nullable=False),
        sa.Column("token", sa.String(length=512), nullable=False),
        sa.Column("platform", sa.String(length=32), nullable=False, server_default="android"),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("token"),
    )
    op.create_index("ix_device_push_tokens_user_id", "device_push_tokens", ["user_id"], unique=False)
    op.create_index("ix_device_push_tokens_role", "device_push_tokens", ["role"], unique=False)

    op.create_table(
        "eta_prediction_logs",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("emergency_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("driver_id", sa.String(length=255), nullable=True),
        sa.Column("provider", sa.String(length=50), nullable=False),
        sa.Column("predicted_eta_minutes", sa.Float(), nullable=False),
        sa.Column("predicted_distance_km", sa.Float(), nullable=False),
        sa.Column("actual_duration_minutes", sa.Float(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["emergency_id"], ["emergencies.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_eta_prediction_logs_emergency_id", "eta_prediction_logs", ["emergency_id"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_eta_prediction_logs_emergency_id", table_name="eta_prediction_logs")
    op.drop_table("eta_prediction_logs")
    op.drop_index("ix_device_push_tokens_role", table_name="device_push_tokens")
    op.drop_index("ix_device_push_tokens_user_id", table_name="device_push_tokens")
    op.drop_table("device_push_tokens")
    op.drop_index("ix_emergencies_status_created", table_name="emergencies")
    op.drop_index("ix_driver_locations_driver_recorded", table_name="driver_locations")
    op.drop_column("ambulances", "availability_status")
