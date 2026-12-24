"""What the first agent of a run gets to work on, in words."""

from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncConnection

from app.db.tables import projects, runs, stories, story_tasks


async def describe_task(connection: AsyncConnection, run_id: str) -> str:
    """The story with its criteria, the task of it, and the prompt: whatever the run has."""
    query = (
        select(
            runs.c.prompt,
            projects.c.key,
            stories.c.number,
            stories.c.title,
            stories.c.description,
            stories.c.acceptance_criteria,
            story_tasks.c.number.label("task_number"),
            story_tasks.c.title.label("task_title"),
            story_tasks.c.description.label("task_description"),
        )
        .join(projects, projects.c.id == runs.c.project_id)
        .outerjoin(stories, stories.c.id == runs.c.story_id)
        .outerjoin(story_tasks, story_tasks.c.id == runs.c.task_id)
        .where(runs.c.id == run_id)
    )
    return task_text(dict((await connection.execute(query)).mappings().one()))


def task_text(work: dict[str, Any]) -> str:
    parts: list[str] = []
    if work["title"]:
        parts += [f"{work['key']}-{work['number']}: {work['title']}", work["description"]]
        criteria = "\n".join(f"- {criterion['text']}" for criterion in work["acceptance_criteria"])
        parts.append(f"Acceptance criteria:\n{criteria}" if criteria else "")
        if work["task_title"]:
            parts += [f"Work only on task {work['task_number']}: {work['task_title']}", work["task_description"]]
        parts.append(f"Additional instructions:\n{work['prompt']}" if work["prompt"] else "")
    else:  # A quick fix, or the story is gone.
        parts.append(work["prompt"] or "")
    return "\n\n".join(part.strip() for part in parts if part and part.strip())
