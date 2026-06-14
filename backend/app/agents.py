import asyncio
import json
import re
import logging
from typing import Dict, Any, List
from app.ollama_client import OllamaClient

logger = logging.getLogger(__name__)

def sanitize_winner(winner_str: str, contestant_names: List[str]) -> str:
    if not contestant_names:
        return "Tie"
    clean = winner_str.replace('"', '').replace("'", "").strip()
    if clean in contestant_names:
        return clean
    for name in contestant_names:
        if clean.lower() == name.lower():
            return name
    for name in contestant_names:
        if name.lower() in clean.lower():
            return name
    return contestant_names[0]

def _extract_json_block(text: str) -> Dict[str, Any]:
    """Extract and parse the first valid JSON object from text."""
    # Strip deepseek <think>...</think> blocks
    cleaned = re.sub(r"<think>.*?</think>", "", text, flags=re.DOTALL).strip()
    # Try outermost JSON object
    json_match = re.search(r"(\{.*\})", cleaned, re.DOTALL)
    if json_match:
        try:
            return json.loads(json_match.group(1))
        except json.JSONDecodeError:
            pass
    # Try full text
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        pass
    raise ValueError(f"No valid JSON object found in response. Raw (first 500 chars): {text[:500]}")

class RefinerAgent:
    def __init__(self, model: str, client: OllamaClient):
        self.model = model
        self.client = client

    async def refine_transcript(self, raw_text: str) -> str:
        if not raw_text.strip():
            return "No spoken response was provided."

        system_prompt = (
            "You are a professional Speech Transcription Refiner. "
            "Your ONLY job is to correct grammatical errors, fix punctuation, and remove stutters, filler words (e.g. 'uh', 'um', 'like', 'you know'), or repetitive word artifacts. "
            "CRITICAL: Do NOT alter the speaker's original meaning, intent, tone, arguments, or vocabulary. "
            "Do NOT add new information or summarize. Return only the cleaned transcript text."
        )
        
        prompt = f"Clean the following raw speech transcript while preserving all ideas and tone exactly:\n\n\"{raw_text}\"\n\nCleaned transcript:"
        
        try:
            return await self.client.generate(self.model, prompt, system_prompt=system_prompt)
        except Exception as e:
            logger.error(f"Error in RefinerAgent: {e}")
            return raw_text

class ReasoningJudgeAgent:
    def __init__(self, model: str, client: OllamaClient):
        self.name = "Reasoning Judge"
        self.model = model
        self.client = client

    def _build_prompt(self, topic: str, competition_type: str, contestants: List[Dict[str, str]], rubric: List[str]) -> tuple[str, str]:
        system_prompt = (
            "You are the Reasoning Judge Agent. Your role is to evaluate contestants strictly on LOGIC, DEPTH, COHERENCE, "
            "and CONSISTENCY of reasoning in their speeches.\n\n"
            "ABSOLUTE RULES — violating any of these is a critical failure:\n"
            "1. Every claim in 'strengths', 'weaknesses', 'reasoning', and 'extraordinary_quality' MUST be supported by a "
            "direct quote or paraphrase from the contestant's actual speech. Write it like: '...as seen in their statement: \"[quote]\"'\n"
            "2. Do NOT invent facts, techniques, or arguments that are NOT present in the speeches.\n"
            "3. Grammar mistakes, unclear sentences, and logical fallacies MUST be noted in 'weaknesses' with the exact line cited.\n"
            "4. Scores MUST reflect the actual quality: a weak, short, or error-prone speech cannot score above 6.\n"
            "5. The winner MUST be the contestant with the highest average rubric score. If scores are very close, "
            "cite a specific extraordinary quality found ONLY in that contestant's text.\n"
            "6. Return ONLY valid JSON. No preamble, no markdown code fences, no commentary."
        )

        contestants_text = ""
        for idx, c in enumerate(contestants, 1):
            contestants_text += f"[CONTESTANT {idx}] NAME: {c['name']}\nSPEECH:\n{c['clean_text']}\n\n"

        contestant_names_str = ", ".join([f'"{c["name"]}"' for c in contestants])
        rubric_instructions = "\n".join([f"- \"{crit}\": Score 0-10." for crit in rubric])
        rubric_schema_items = ",\n          ".join([f'"{crit}": 0' for crit in rubric])

        contestants_schema = ""
        for c in contestants:
            contestants_schema += f'''    "{c["name"]}": {{
      "rubric_scores": {{
          {rubric_schema_items}
      }},
      "overall": 0.0,
      "strengths": "Cite specific lines from the speech that show logical strength.",
      "weaknesses": "Cite specific lines from the speech that show logical weaknesses or grammar/argument errors."
    }},\n'''

        prompt = f"""Competition Type: {competition_type}
Topic: {topic}

SPEECHES TO EVALUATE:
{contestants_text}

RUBRIC CRITERIA (score each 0-10):
{rubric_instructions}

INSTRUCTIONS:
- Read each speech carefully. Score each rubric criterion based on WHAT IS ACTUALLY SAID.
- After scoring, compute the average rubric score for each contestant (this is their "overall").
- The contestant with the highest "overall" score is the winner.
- If the scores are close (within 0.5 points), identify a specific extraordinary quality from the winner's text.
- DO NOT pick a winner who has a lower average score than another contestant.

Return ONLY this JSON (no markdown fences, no extra text):
{{
  "contestants": {{
{contestants_schema}  }},
  "winner": "Exact name of winner — must be one of: {contestant_names_str}",
  "extraordinary_quality": "A specific, quote-backed quality from the winner's speech that sets them apart.",
  "reasoning": "Explain score-by-score why this contestant won. Reference actual lines from their speech."
}}"""

        return system_prompt, prompt

    async def evaluate(self, topic: str, competition_type: str, contestants: List[Dict[str, str]], rubric: List[str]) -> Dict[str, Any]:
        system_prompt, prompt = self._build_prompt(topic, competition_type, contestants, rubric)
        raw_response = None
        try:
            raw_response = await self.client.generate(self.model, prompt, system_prompt=system_prompt, json_mode=True)
            data = _extract_json_block(raw_response)
            self._validate_schema(data, contestants, rubric)
            self._auto_compute_overall(data, contestants, rubric)
            data["winner"] = sanitize_winner(data.get("winner", ""), [c["name"] for c in contestants])
            self._enforce_score_based_winner(data, contestants)
            return data
        except Exception as e:
            logger.warning(f"{self.name}: First attempt failed ({e}). Retrying with simplified prompt...")
            return await self._retry_evaluate(topic, competition_type, contestants, rubric, str(e))

    async def _retry_evaluate(self, topic: str, competition_type: str, contestants: List[Dict[str, str]], rubric: List[str], prior_error: str) -> Dict[str, Any]:
        contestant_names_str = ", ".join([f'"{c["name"]}"' for c in contestants])
        rubric_keys = ", ".join([f'"{r}"' for r in rubric])
        speeches = "\n\n".join([f'NAME: {c["name"]}\nSPEECH: {c["clean_text"]}' for c in contestants])

        retry_prompt = f"""You previously failed to produce valid JSON. Error: {prior_error}

Topic: {topic}
Speeches:
{speeches}

Score each contestant on these rubric items (0-10): {rubric_keys}
Pick the winner as the one with the highest average score.

Return ONLY valid JSON in this exact format, nothing else:
{{
  "contestants": {{{"".join([f'''
    "{c["name"]}": {{"rubric_scores": {{{", ".join([f'"{r}": 5' for r in rubric])}}}, "overall": 5.0, "strengths": "...", "weaknesses": "..."}}''' for c in contestants])}
  }},
  "winner": "one of {contestant_names_str}",
  "extraordinary_quality": "...",
  "reasoning": "..."
}}"""
        try:
            raw = await self.client.generate(self.model, retry_prompt, system_prompt="Return only valid JSON. No text before or after the JSON object.", json_mode=True)
            data = _extract_json_block(raw)
            self._validate_schema(data, contestants, rubric)
            self._auto_compute_overall(data, contestants, rubric)
            data["winner"] = sanitize_winner(data.get("winner", ""), [c["name"] for c in contestants])
            self._enforce_score_based_winner(data, contestants)
            return data
        except Exception as e:
            logger.error(f"{self.name}: Retry also failed: {e}")
            return self._fallback_evaluation(str(e), contestants, rubric)

    def _validate_schema(self, data: Dict[str, Any], contestants: List[Dict[str, str]], rubric: List[str]):
        if "contestants" not in data:
            raise ValueError("Missing 'contestants' key in response")

    def _auto_compute_overall(self, data: Dict[str, Any], contestants: List[Dict[str, str]], rubric: List[str]):
        """Recompute 'overall' as the average of rubric_scores to prevent judge inflation."""
        for c in contestants:
            name = c["name"]
            entry = data.get("contestants", {}).get(name)
            if entry and "rubric_scores" in entry and entry["rubric_scores"]:
                scores = [v for v in entry["rubric_scores"].values() if isinstance(v, (int, float))]
                if scores:
                    entry["overall"] = round(sum(scores) / len(scores), 2)

    def _enforce_score_based_winner(self, data: Dict[str, Any], contestants: List[Dict[str, str]]):
        """Override the judge's winner pick if it doesn't match the highest scoring contestant."""
        highest_score = -1.0
        highest_name = contestants[0]["name"] if contestants else ""
        for c in contestants:
            name = c["name"]
            score = data.get("contestants", {}).get(name, {}).get("overall", 0)
            if score > highest_score:
                highest_score = score
                highest_name = name
        current_winner = data.get("winner", "")
        if current_winner != highest_name:
            logger.warning(f"{self.name}: Overriding incorrect winner '{current_winner}' -> '{highest_name}' (score: {highest_score})")
            data["winner"] = highest_name
            data["reasoning"] = (
                f"[Score-based correction] {highest_name} scored the highest average ({highest_score}/10) across all rubric criteria. "
                + data.get("reasoning", "")
            )

    def _fallback_evaluation(self, error_msg: str, contestants: List[Dict[str, str]], rubric: List[str]) -> Dict[str, Any]:
        fallback = {
            "contestants": {},
            "winner": contestants[0]["name"] if contestants else "Tie",
            "extraordinary_quality": "Judge error — scores unavailable",
            "reasoning": f"Judge error: {error_msg}"
        }
        for c in contestants:
            fallback["contestants"][c["name"]] = {
                "rubric_scores": {crit: 0 for crit in rubric},
                "overall": 0,
                "strengths": "Unavailable due to judge error",
                "weaknesses": error_msg
            }
        return fallback


class AnalyticalJudgeAgent:
    def __init__(self, model: str, client: OllamaClient):
        self.name = "Analytical Judge"
        self.model = model
        self.client = client

    def _build_prompt(self, topic: str, competition_type: str, contestants: List[Dict[str, str]], rubric: List[str]) -> tuple[str, str]:
        system_prompt = (
            "You are the Analytical Judge Agent. Your role is to evaluate contestants on STRUCTURE, PERSUASIVENESS, "
            "VOCABULARY RICHNESS, GRAMMAR, and LANGUAGE CLARITY.\n\n"
            "ABSOLUTE RULES — violating any of these is a critical failure:\n"
            "1. Every claim in 'strengths', 'weaknesses', 'reasoning', and 'extraordinary_quality' MUST be backed by a "
            "direct quote or exact paraphrase from the contestant's speech. Write: '...as shown in: \"[exact line]\"'\n"
            "2. Do NOT invent stylistic techniques, vocabulary, or structural elements not present in the speech.\n"
            "3. Grammatical errors, awkward phrasing, unclear sentences, and poor transitions MUST be explicitly quoted in 'weaknesses'.\n"
            "4. A short, repetitive, or grammatically poor speech CANNOT score above 6.\n"
            "5. The winner MUST be the contestant with the highest average rubric score. If scores are close (within 0.5), "
            "cite a specific extraordinary quality found ONLY in that contestant's actual text.\n"
            "6. Return ONLY valid JSON. No preamble, no markdown code fences, no commentary."
        )

        contestants_text = ""
        for idx, c in enumerate(contestants, 1):
            contestants_text += f"[CONTESTANT {idx}] NAME: {c['name']}\nSPEECH:\n{c['clean_text']}\n\n"

        contestant_names_str = ", ".join([f'"{c["name"]}"' for c in contestants])
        rubric_instructions = "\n".join([f"- \"{crit}\": Score 0-10." for crit in rubric])
        rubric_schema_items = ",\n          ".join([f'"{crit}": 0' for crit in rubric])

        contestants_schema = ""
        for c in contestants:
            contestants_schema += f'''    "{c["name"]}": {{
      "rubric_scores": {{
          {rubric_schema_items}
      }},
      "overall": 0.0,
      "strengths": "Cite specific lines/phrases from the speech that show structural or stylistic strength.",
      "weaknesses": "Cite specific lines/phrases from the speech that show grammatical errors, poor structure, or weak vocabulary."
    }},\n'''

        prompt = f"""Competition Type: {competition_type}
Topic: {topic}

SPEECHES TO EVALUATE:
{contestants_text}

RUBRIC CRITERIA (score each 0-10):
{rubric_instructions}

INSTRUCTIONS:
- Read each speech carefully. Score each rubric criterion based on WHAT IS ACTUALLY WRITTEN.
- After scoring, compute the average rubric score for each contestant (this is their "overall").
- The contestant with the highest "overall" score is the winner.
- If scores are close (within 0.5 points), identify a specific extraordinary quality from the winner's text.
- DO NOT pick a winner who has a lower average score than another contestant.
- Pay special attention to grammar errors, run-on sentences, incorrect word usage, and unclear phrasing — these lower scores.

Return ONLY this JSON (no markdown fences, no extra text):
{{
  "contestants": {{
{contestants_schema}  }},
  "winner": "Exact name of winner — must be one of: {contestant_names_str}",
  "extraordinary_quality": "A specific, quote-backed quality from the winner's speech that sets them apart.",
  "reasoning": "Explain score-by-score why this contestant won. Reference actual lines from their speech."
}}"""

        return system_prompt, prompt

    async def evaluate(self, topic: str, competition_type: str, contestants: List[Dict[str, str]], rubric: List[str]) -> Dict[str, Any]:
        system_prompt, prompt = self._build_prompt(topic, competition_type, contestants, rubric)
        raw_response = None
        try:
            raw_response = await self.client.generate(self.model, prompt, system_prompt=system_prompt, json_mode=True)
            data = _extract_json_block(raw_response)
            self._validate_schema(data, contestants, rubric)
            self._auto_compute_overall(data, contestants, rubric)
            data["winner"] = sanitize_winner(data.get("winner", ""), [c["name"] for c in contestants])
            self._enforce_score_based_winner(data, contestants)
            return data
        except Exception as e:
            logger.warning(f"{self.name}: First attempt failed ({e}). Retrying with simplified prompt...")
            return await self._retry_evaluate(topic, competition_type, contestants, rubric, str(e))

    async def _retry_evaluate(self, topic: str, competition_type: str, contestants: List[Dict[str, str]], rubric: List[str], prior_error: str) -> Dict[str, Any]:
        contestant_names_str = ", ".join([f'"{c["name"]}"' for c in contestants])
        rubric_keys = ", ".join([f'"{r}"' for r in rubric])
        speeches = "\n\n".join([f'NAME: {c["name"]}\nSPEECH: {c["clean_text"]}' for c in contestants])

        retry_prompt = f"""You previously failed to produce valid JSON. Error: {prior_error}

Topic: {topic}
Speeches:
{speeches}

Score each contestant on these rubric items (0-10): {rubric_keys}
Pick the winner as the one with the highest average score.

Return ONLY valid JSON in this exact format, nothing else:
{{
  "contestants": {{{"".join([f'''
    "{c["name"]}": {{"rubric_scores": {{{", ".join([f'"{r}": 5' for r in rubric])}}}, "overall": 5.0, "strengths": "...", "weaknesses": "..."}}''' for c in contestants])}
  }},
  "winner": "one of {contestant_names_str}",
  "extraordinary_quality": "...",
  "reasoning": "..."
}}"""
        try:
            raw = await self.client.generate(self.model, retry_prompt, system_prompt="Return only valid JSON. No text before or after the JSON object.", json_mode=True)
            data = _extract_json_block(raw)
            self._validate_schema(data, contestants, rubric)
            self._auto_compute_overall(data, contestants, rubric)
            data["winner"] = sanitize_winner(data.get("winner", ""), [c["name"] for c in contestants])
            self._enforce_score_based_winner(data, contestants)
            return data
        except Exception as e:
            logger.error(f"{self.name}: Retry also failed: {e}")
            return self._fallback_evaluation(str(e), contestants, rubric)

    def _validate_schema(self, data: Dict[str, Any], contestants: List[Dict[str, str]], rubric: List[str]):
        if "contestants" not in data:
            raise ValueError("Missing 'contestants' key in response")

    def _auto_compute_overall(self, data: Dict[str, Any], contestants: List[Dict[str, str]], rubric: List[str]):
        """Recompute 'overall' as the average of rubric_scores to prevent judge inflation."""
        for c in contestants:
            name = c["name"]
            entry = data.get("contestants", {}).get(name)
            if entry and "rubric_scores" in entry and entry["rubric_scores"]:
                scores = [v for v in entry["rubric_scores"].values() if isinstance(v, (int, float))]
                if scores:
                    entry["overall"] = round(sum(scores) / len(scores), 2)

    def _enforce_score_based_winner(self, data: Dict[str, Any], contestants: List[Dict[str, str]]):
        """Override the judge's winner pick if it doesn't match the highest scoring contestant."""
        highest_score = -1.0
        highest_name = contestants[0]["name"] if contestants else ""
        for c in contestants:
            name = c["name"]
            score = data.get("contestants", {}).get(name, {}).get("overall", 0)
            if score > highest_score:
                highest_score = score
                highest_name = name
        current_winner = data.get("winner", "")
        if current_winner != highest_name:
            logger.warning(f"{self.name}: Overriding incorrect winner '{current_winner}' -> '{highest_name}' (score: {highest_score})")
            data["winner"] = highest_name
            data["reasoning"] = (
                f"[Score-based correction] {highest_name} scored the highest average ({highest_score}/10) across all rubric criteria. "
                + data.get("reasoning", "")
            )

    def _fallback_evaluation(self, error_msg: str, contestants: List[Dict[str, str]], rubric: List[str]) -> Dict[str, Any]:
        fallback = {
            "contestants": {},
            "winner": contestants[0]["name"] if contestants else "Tie",
            "extraordinary_quality": "Judge error — scores unavailable",
            "reasoning": f"Judge error: {error_msg}"
        }
        for c in contestants:
            fallback["contestants"][c["name"]] = {
                "rubric_scores": {crit: 0 for crit in rubric},
                "overall": 0,
                "strengths": "Unavailable due to judge error",
                "weaknesses": error_msg
            }
        return fallback


class CompetitionManager:
    def __init__(self, settings_models: Dict[str, str], ollama_url: str):
        self.client = OllamaClient(ollama_url)
        self.refiner = RefinerAgent(settings_models.get("refiner", "qwen2.5:3b"), self.client)
        self.judge_reasoning = ReasoningJudgeAgent(settings_models.get("judge_reasoning", "deepseek-r1:8b"), self.client)
        self.judge_analytical = AnalyticalJudgeAgent(settings_models.get("judge_analytical", "qwen2.5:7b"), self.client)

    async def run_competition_with_transcripts(self, topic: str, competition_type: str, contestants_input: List[Any], rubric: List[str]) -> Dict[str, Any]:
        logger.info(f"Refining {len(contestants_input)} speech transcripts concurrently...")
        
        refining_tasks = [self.refiner.refine_transcript(c.raw_text) for c in contestants_input]
        clean_transcripts = await asyncio.gather(*refining_tasks)

        contestants = []
        for c, clean_text in zip(contestants_input, clean_transcripts):
            contestants.append({
                "name": c.name,
                "raw_text": c.raw_text,
                "clean_text": clean_text
            })

        logger.info("Speeches refined. Invoking Judges with dynamic rubrics...")
        res_reasoning, res_analytical = await asyncio.gather(
            self.judge_reasoning.evaluate(topic, competition_type, contestants, rubric),
            self.judge_analytical.evaluate(topic, competition_type, contestants, rubric)
        )

        first_name = contestants[0]["name"] if contestants else ""
        failed_reasoning = res_reasoning.get("contestants", {}).get(first_name, {}).get("strengths", "").startswith("Unavailable") if first_name else False
        failed_analytical = res_analytical.get("contestants", {}).get(first_name, {}).get("strengths", "").startswith("Unavailable") if first_name else False

        winner_reasoning = res_reasoning.get("winner", "Tie")
        winner_analytical = res_analytical.get("winner", "Tie")

        # Determine consensus and potential negotiation
        if failed_reasoning and not failed_analytical:
            logger.warning("Reasoning judge failed. Using Analytical Judge scores directly.")
            consensus_result = self._resolve_consensus(res_reasoning, res_analytical, None, contestants, rubric)
            consensus_result["winner"] = sanitize_winner(winner_analytical, [c["name"] for c in contestants])
            consensus_result["verdict_type"] = "Analytical Judge Verdict (Reasoning Judge Unavailable)"
            consensus_result["reasoning"] = res_analytical.get("reasoning", "Decided solely by Analytical Judge.")
            consensus_result["extraordinary_quality"] = res_analytical.get("extraordinary_quality", "Rubric performance.")
        elif failed_analytical and not failed_reasoning:
            logger.warning("Analytical judge failed. Using Reasoning Judge scores directly.")
            consensus_result = self._resolve_consensus(res_reasoning, res_analytical, None, contestants, rubric)
            consensus_result["winner"] = sanitize_winner(winner_reasoning, [c["name"] for c in contestants])
            consensus_result["verdict_type"] = "Reasoning Judge Verdict (Analytical Judge Unavailable)"
            consensus_result["reasoning"] = res_reasoning.get("reasoning", "Decided solely by Reasoning Judge.")
            consensus_result["extraordinary_quality"] = res_reasoning.get("extraordinary_quality", "Rubric performance.")
        else:
            # Both succeeded or both failed
            negotiation_data = None
            if winner_reasoning != winner_analytical or winner_reasoning == "Tie" or winner_analytical == "Tie":
                logger.info("Judges disagreed. Initiating collaboration negotiation...")
                negotiation_data = await self._negotiate_winner(topic, competition_type, contestants, res_reasoning, res_analytical)
                if negotiation_data:
                    negotiation_data["winner"] = sanitize_winner(negotiation_data.get("winner", ""), [c["name"] for c in contestants])

            consensus_result = self._resolve_consensus(res_reasoning, res_analytical, negotiation_data, contestants, rubric)

        return {
            "contestants": contestants,
            "judge_reasoning_result": res_reasoning,
            "judge_analytical_result": res_analytical,
            "consensus_result": consensus_result
        }

    async def _negotiate_winner(self, topic: str, competition_type: str, contestants: List[Dict[str, str]], res_reasoning: Dict[str, Any], res_analytical: Dict[str, Any]) -> Dict[str, Any]:
        system_prompt = (
            "You are the Lead Judge Facilitator. The Reasoning Judge and the Analytical Judge disagreed on the winner. "
            "Review both judges' scores and reasoning. The contestant with the higher AVERAGE combined score across both judges wins. "
            "If scores are equal, pick based on an extraordinary quality found only in that contestant's speech. "
            "Do NOT declare a Tie or Split. Your output must be strictly valid JSON — no preamble, no markdown."
        )

        contestants_text = ""
        for c in contestants:
            contestants_text += f"CONTESTANT: {c['name']}\n{c['clean_text']}\n---\n"

        contestant_names_str = ", ".join([f'"{c["name"]}"' for c in contestants])

        # Build score table for context
        score_table = ""
        for c in contestants:
            name = c["name"]
            r_score = res_reasoning.get("contestants", {}).get(name, {}).get("overall", 0)
            a_score = res_analytical.get("contestants", {}).get(name, {}).get("overall", 0)
            avg = round((r_score + a_score) / 2, 2)
            score_table += f"  {name}: Reasoning={r_score}, Analytical={a_score}, Combined Avg={avg}\n"

        prompt = f"""Competition Type: {competition_type}
Topic: {topic}

Speeches:
---
{contestants_text}

Combined Scores:
{score_table}

Reasoning Judge chose: "{res_reasoning.get('winner')}" — {res_reasoning.get('reasoning', '')}
Analytical Judge chose: "{res_analytical.get('winner')}" — {res_analytical.get('reasoning', '')}

Select the winner based on highest combined average score. If tied, cite an extraordinary quality from their speech.

Return ONLY valid JSON:
{{
  "winner": "one of: {contestant_names_str}",
  "extraordinary_quality": "A specific quality from their actual speech text.",
  "collaborative_reasoning": "Explain the score comparison and why this contestant won overall."
}}"""
        try:
            raw_response = await self.client.generate(self.judge_reasoning.model, prompt, system_prompt=system_prompt, json_mode=True)
            data = _extract_json_block(raw_response)
            return data
        except Exception as e:
            logger.error(f"Error in dual-judge negotiation: {e}")
            # Fallback: pick by combined average
            highest_score = -1.0
            winner = contestants[0]["name"] if contestants else "Tie"
            for c in contestants:
                name = c["name"]
                r_score = res_reasoning.get("contestants", {}).get(name, {}).get("overall", 0)
                a_score = res_analytical.get("contestants", {}).get(name, {}).get("overall", 0)
                avg = (r_score + a_score) / 2
                if avg > highest_score:
                    highest_score = avg
                    winner = name
            return {
                "winner": winner,
                "extraordinary_quality": "Highest combined average score across both judges.",
                "collaborative_reasoning": f"Negotiation agent failed. Resolved via combined score average. Winner: {winner} (avg: {highest_score:.2f}/10)."
            }

    def _resolve_consensus(self, res_a: Dict[str, Any], res_b: Dict[str, Any], negotiation_data: Dict[str, Any] = None, contestants: List[Dict[str, str]] = None, rubric: List[str] = None) -> Dict[str, Any]:
        first_name = contestants[0]["name"] if contestants else ""
        failed_a = res_a.get("contestants", {}).get(first_name, {}).get("strengths", "").startswith("Unavailable") if first_name else False
        failed_b = res_b.get("contestants", {}).get(first_name, {}).get("strengths", "").startswith("Unavailable") if first_name else False

        if negotiation_data:
            consensus_winner = negotiation_data.get("winner", contestants[0]["name"] if contestants else "Tie")
            verdict_type = "Collaborative Agreement"
            consensus_reasoning = negotiation_data.get("collaborative_reasoning", "")
            extraordinary = negotiation_data.get("extraordinary_quality", "")
        else:
            if failed_a and not failed_b:
                consensus_winner = res_b.get("winner", contestants[0]["name"] if contestants else "Tie")
                verdict_type = "Analytical Judge Verdict"
                consensus_reasoning = res_b.get("reasoning", "")
                extraordinary = res_b.get("extraordinary_quality", "Exceptional rubric performance.")
            elif failed_b and not failed_a:
                consensus_winner = res_a.get("winner", contestants[0]["name"] if contestants else "Tie")
                verdict_type = "Reasoning Judge Verdict"
                consensus_reasoning = res_a.get("reasoning", "")
                extraordinary = res_a.get("extraordinary_quality", "Exceptional rubric performance.")
            else:
                consensus_winner = res_a.get("winner", contestants[0]["name"] if contestants else "Tie")
                verdict_type = "Unanimous Decision"
                consensus_reasoning = f"Both the Reasoning and Analytical Judges unanimously agreed that {consensus_winner} is the winner."
                extraordinary = res_a.get("extraordinary_quality", "") or res_b.get("extraordinary_quality", "Exceptional execution of rubric criteria")

        consensus_winner = sanitize_winner(consensus_winner, [c["name"] for c in contestants])

        consensus_scores = {}
        for c in contestants:
            name = c["name"]
            con_a_scores = res_a.get("contestants", {}).get(name, {})
            con_b_scores = res_b.get("contestants", {}).get(name, {})
            
            rubric_a = con_a_scores.get("rubric_scores", {})
            rubric_b = con_b_scores.get("rubric_scores", {})
            avg_rubric = {}
            for crit in rubric:
                val_a = rubric_a.get(crit, 0)
                val_b = rubric_b.get(crit, 0)
                if failed_a and not failed_b:
                    avg_rubric[crit] = val_b
                elif failed_b and not failed_a:
                    avg_rubric[crit] = val_a
                else:
                    avg_rubric[crit] = round((val_a + val_b) / 2, 1)

            if failed_a and not failed_b:
                overall = con_b_scores.get("overall", 0)
            elif failed_b and not failed_a:
                overall = con_a_scores.get("overall", 0)
            else:
                overall = round((con_a_scores.get("overall", 0) + con_b_scores.get("overall", 0)) / 2, 2)

            consensus_scores[name] = {
                "rubric_scores": avg_rubric,
                "overall": overall
            }

        # Mathematical Winner Check:
        # Enforce that the final winner must be the contestant with the highest consensus overall score
        highest_score = -1.0
        highest_scoring_names = []
        for name, data in consensus_scores.items():
            if data["overall"] > highest_score:
                highest_score = data["overall"]
                highest_scoring_names = [name]
            elif data["overall"] == highest_score:
                highest_scoring_names.append(name)

        if consensus_winner not in highest_scoring_names:
            logger.warning(f"Final override: '{consensus_winner}' -> '{highest_scoring_names[0]}' (score: {highest_score})")
            consensus_winner = highest_scoring_names[0]
            consensus_reasoning = (
                f"[Mathematical correction] {consensus_winner} achieved the highest consensus score of {highest_score}/10 "
                f"across all rubric criteria, making them the rightful winner. " + consensus_reasoning
            )

        return {
            "contestants": consensus_scores,
            "winner": consensus_winner,
            "verdict_type": verdict_type,
            "reasoning": consensus_reasoning,
            "extraordinary_quality": extraordinary
        }

    async def close(self):
        await self.client.close()
