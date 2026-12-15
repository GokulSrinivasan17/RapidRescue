"""add emergency idempotency_key

Revision ID: 8b9c0d1e2f3a
Revises: 7a89b01c2d3e
Create Date: 2026-12-15 17:35:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "8b9c0d1e2f3a"
down_revision: Union[str, Sequence[str], None] = "7a89b01c2d3e"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "emergencies",
        sa.Column("idempotency_key", sa.String(length=128), nullable=True),
    )
    op.create_index(
        "ix_emergencies_idempotency_key",
        "emergencies",
        ["idempotency_key"],
        unique=True,
    )


def downgrade() -> None:
    op.drop_index("ix_emergencies_idempotency_key", table_name="emergencies")
    op.drop_column("emergencies", "idempotency_key")
