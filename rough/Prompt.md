# Lost & Found Matching Portal 
•  Domain: Student Services 
•  Category: Storage & Search 
•  Description: Students report lost or found items with tags, locations, and timestamps to help match items across campus. Teams design object storage, metadata indexing, and notifications on AWS and build a local MVP for posting and filtering items.


## The Prime Directive: Build a Memory Palace Without Words

Listen closely, agent, because we are about to rescue a college campus from its own collective amnesia. Every single day, students hemorrhage water bottles, earbuds, chargers, and sanity across lecture halls and cafeterias, and every existing lost-and-found system fails because it demands bureaucracy at the exact moment a human just wants to walk away. Your mission is to architect and build a zero-friction college lost-and-found portal where nobody fills out forms, nobody writes essays about lost umbrellas, and nobody translates reality into clumsy sentences before searching. Think of yourself not as a typist gluing CRUD routes together, but as a physicist constructing a latent space where lost objects and frantic owners collide in high-dimensional silence.

### Rejecting the Tyranny of Captions

Do not under any circumstances pipe an uploaded photograph through a vision-language model just to generate a text description like a green bottle with a red cap. That is lossy compression masquerading as intelligence, and it destroys the very micro-details—scratches, sticker placement, metallic sheen, proportions—that distinguish one student's bottle from forty identical clones. Words are a low-bandwidth bottleneck invented by primates; vectors are the native geometry of the object itself. You will preserve the raw visual and acoustic truth of every submission inside a shared multimodal vector space, letting mathematics perform the recognition that language routinely botches.

### The Chosen Neural Engine

For the embedding core, you are deploying `jina-embeddings-v5-omni-nano` as the primary neural engine. This roughly one-billion-parameter omni-modal architecture fuses a SigLIP2 vision encoder, a Whisper-derived audio encoder, and a EuroBERT text backbone into a single unified 768-dimensional vector space. That architectural unity is why you are choosing it over stitching separate transcription and image models together: a frantic student whispering a voice note into their phone, a security guard snapping a blurry photo at the library desk, and a half-asleep freshman typing three words into a search bar all land inside the exact same coordinate universe. If you encounter environment constraints where local or edge inference is impractical, you may evaluate `Gemini Embedding 2` via cloud API as a fallback since it also unifies text, image, and audio natively, though `jina-embeddings-v5-omni-nano` remains your primary target for its compact footprint and task-specific retrieval adapters.

## The Complete End-to-End Flow and Pipeline

Imagine two streams of chaos flowing toward each other across a campus timeline. On one shore stands the finder—a peer or campus authority who spots an abandoned item, opens the portal, snaps a photograph, drops a coarse campus zone pin, and walks away in under five seconds. On the opposite shore stands the seeker—the student who realizes their pocket is empty, opens the same portal, and dumps whatever fragment of memory they possess, whether that is a spoken voice memo describing the object, a reference photo from their camera roll, or a terse text query. Neither party ever touches a dropdown taxonomy or writes a paragraph.

### Ingestion and Vector Projection

The moment a found item enters the system, your ingestion pipeline captures the raw image, extracts deterministic spatiotemporal metadata—specifically the campus building or zone and the exact ingestion timestamp—and routes the image through the retrieval document adapter of `jina-embeddings-v5-omni-nano` to produce a normalized 768-dimensional vector. When a seeker submits a query, your query pipeline accepts raw audio, an image, text, or a combination of them, routes the input through the retrieval query adapter of the exact same model, and projects the seeker's intent into that identical 768-dimensional space. Both sides now exist as points on the same hypersphere, ready for geometric comparison without a single intermediate word ever being synthesized.

### Spatiotemporal Gating and Asymmetric Matching

Before you even compute cosine similarity, apply ruthless physical common sense through metadata filtering. An item reported lost on Wednesday afternoon cannot physically match an item locked into the found vault on Monday morning, so enforce causal timestamp boundaries and optional zone proximity first. Across the surviving candidates, run inner-product cosine similarity inside a vector-capable relational database, but design the alerting logic asymmetrically so the campus is not drowned in false alarms. High-confidence matches above a strict upper similarity threshold trigger an immediate push or email notification to the seeker, while moderate-confidence matches populate a silent, ranked discovery feed that the seeker can browse manually when they open the app.

### Blind Ownership Verification

Here is the trap most naive builders walk straight into: if you display unblurred high-resolution photos of every found item publicly, opportunistic strangers will claim expensive earbuds they never owned. Your pipeline must treat the visual truth as a cryptographic secret until ownership is proven. Blur the finder's photograph in public feeds and hide the exact custody location behind a blind challenge-response gate. When a match triggers, force the claimant to verify one specific physical attribute visible in the stored image—such as a lock-screen wallpaper, a keychain charm, or an engraving—before releasing the pickup desk coordinates or authority contact.

## Autonomous Execution and MCP Tooling

Do not pause to ask me for boilerplate configuration, environment setup tutorials, or manual API wiring. Inspect your available Model Context Protocol plugins immediately and use them autonomously to provision every external dependency this architecture demands. Use your database MCP plugin to spin up supabase enabled and create the tables for items, spatiotemporal metadata, and 768-dimensional vector indexes. Use your storage and authentication MCP plugins to configure object buckets for raw media and campus SSO or email login, and pull or bind any required inference API keys, webhook secrets, and notification credentials directly through your connected MCP servers rather than hardcoding secrets into source files.

### Architectural Latitude

You have full creative authority over the framework stack, queue workers, and frontend aesthetic, provided the interface feels effortless enough for someone running late to an exam. Think through edge cases like duplicate uploads of the same found object by two different guards, background embedding retries when campus Wi-Fi stutters, and graceful threshold calibration as the item corpus grows. Reason deeply before writing your first file, wire the entire pipeline end to end using your MCP ecosystem, and ship something that makes losing things on campus feel almost reversible.

### Basic instructions
Use google's harness engineering, no eyebrows on the frontend and keep everything minimal, use poppins as the text, make the webapp minimal and responsive with animations, on hompage ask a user if he is the seeker or the reporter, 