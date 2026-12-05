
use serde::{Serialize, Deserialize};

// Memory အတွက် Data Structure
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Memory {
    pub content: String,
    pub timestamp: u64,
    pub memory_type: MemoryType,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum MemoryType {
    Private,   // Chat 1 – Local only
    Public,    // Chat 2 – Shared DB
}

// Agent အတွက် Data Structure
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentQuery {
    pub query: String,
    pub context: Vec<Memory>,
}

// Main processing function
pub fn process_agent_query(query: &AgentQuery) -> String {
    // ဒီမှာ Fabryk + Hybrid Search Logic ထည့်မယ်
    // လက်ရှိအတွက် ရိုးရိုး example
    format!("Processing: {} with {} memories", query.query, query.context.len())
}

// Memory သိမ်းတဲ့ function
pub fn store_memory(memory: Memory) -> bool {
    // DB ထဲသိမ်းမယ် (LanceDB/SurrealDB)
    println!("Storing memory: {}", memory.content);
    true
}