"""add patient medical fields and emergency contacts

Revision ID: 9c0d1e2f3a4b
Revises: 8b9c0d1e2f3a
Create Date: 2026-12-15 17:45:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


revision: str = "9c0d1e2f3a4b"
down_revision: Union[str, Sequence[str], None] = "8b9c0d1e2f3a"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("patients", sa.Column("allergies", sa.Text(), nullable=True))
    op.add_column("patients", sa.Column("medical_conditions", sa.Text(), nullable=True))

    op.create_table(
        "patient_emergency_contacts",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("patient_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column("relationship", sa.String(length=100), nullable=True),
        sa.Column("mobile_number", sa.String(length=50), nullable=False),
        sa.Column("notify_on_sos", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["patient_id"], ["patients.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_patient_emergency_contacts_id",
        "patient_emergency_contacts",
        ["id"],
        unique=False,
    )
    op.create_index(
        "ix_patient_emergency_contacts_patient_id",
        "patient_emergency_contacts",
        ["patient_id"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_patient_emergency_contacts_patient_id", table_name="patient_emergency_contacts")
    op.drop_index("ix_patient_emergency_contacts_id", table_name="patient_emergency_contacts")
    op.drop_table("patient_emergency_contacts")
    op.drop_column("patients", "medical_conditions")
    op.drop_column("patients", "allergies")
