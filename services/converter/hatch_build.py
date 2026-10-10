"""Package the canonical shared schema without maintaining a second source copy."""

from pathlib import Path
from hatchling.builders.hooks.plugin.interface import BuildHookInterface


class CustomBuildHook(BuildHookInterface):
    def initialize(self, version, build_data):
        root = Path(self.root)
        schema = (root / "../../contracts/book.schema.json").resolve()
        if not schema.is_file():
            schema = root / "src/readmd_converter/book.schema.json"
        if not schema.is_file():
            raise FileNotFoundError("The portable book schema is missing")
        destination = (
            "src/" if self.target_name == "sdist" else ""
        ) + "readmd_converter/book.schema.json"
        build_data["force_include"][str(schema)] = destination
