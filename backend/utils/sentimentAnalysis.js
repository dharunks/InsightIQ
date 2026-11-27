const Sentiment = require('sentiment');

// Advanced sentiment analysis with multiple metrics
class SentimentAnalyzer {
  constructor() {
    this.sentiment = new Sentiment();
    
    // Custom words for interview context
    this.interviewWords = {
      'confident': 3,
      'excited': 3,
      'passionate': 3,
      'experienced': 2,
      'skilled': 2,
      'motivated': 2,
      'enthusiastic': 3,
      'dedicated': 2,
      'professional': 2,
      'capable': 2,
      'nervous': -2,
      'unsure': -2,
      'confused': -2,
      'worried': -2,
      'anxious': -2,
      'uncertain': -1,
      'hesitant': -1
    };
  }

  // Analyze text sentiment with detailed metrics
  analyzeText(text, questionType = 'general') {
    if (!text || typeof text !== 'string') {
      return this.getDefaultAnalysis();
    }

    // Basic sentiment analysis
    const result = this.sentiment.analyze(text);
    const words = text.toLowerCase().split(/\s+/);
    const wordCount = words.length;

    // Apply custom interview-specific words
    let customScore = result.score;
    for (const [word, score] of Object.entries(this.interviewWords)) {
      const regex = new RegExp(`\\b${word}\\b`, 'gi');
      const matches = text.match(regex);
      if (matches) {
        customScore += matches.length * score;
      }
    }

    // Calculate confidence indicators
    const confidenceKeywords = [
      'confident', 'sure', 'certain', 'definitely', 'absolutely',
      'experienced', 'skilled', 'capable', 'proficient', 'expert'
    ];
    
    const uncertaintyKeywords = [
      'maybe', 'perhaps', 'might', 'possibly', 'probably',
      'i think', 'i guess', 'not sure', 'unsure', 'uncertain'
    ];

    const fillerWords = [
      'um', 'uh', 'er', 'like', 'you know', 'actually',
      'basically', 'literally', 'sort of', 'kind of'
    ];

    // Count occurrences
    const confidenceCount = this.countKeywords(text, confidenceKeywords);
    const uncertaintyCount = this.countKeywords(text, uncertaintyKeywords);
    const fillerCount = this.countKeywords(text, fillerWords);

    // Normalize sentiment score to 0-1 range
    const normalizedScore = Math.max(0, Math.min(1, (customScore + 10) / 20));
    
    // Detect nonsensical or random text
    const realWordPattern = /\b[a-z]{3,}\b/g;
    const realWords = text.toLowerCase().match(realWordPattern) || [];
    const realWordRatio = realWords.length / Math.max(1, wordCount);
    
    // Check if text is nonsensical
    const isNonsensical = text.length < 15 || realWordRatio < 0.5 || realWords.length < 2;
    
    // Calculate base confidence score with question type consideration
    let confidenceScore;
    
    if (isNonsensical) {
      // Very low confidence score for nonsensical text
      confidenceScore = 1.0;
    } else if (questionType === 'technical' || questionType === 'programming') {
      // For technical questions, base confidence on answer quality indicators
      const technicalTerms = [
        'function', 'variable', 'array', 'object', 'class', 'method', 'loop', 'condition',
        'database', 'query', 'table', 'index', 'schema', 'relational', 'nosql',
        'algorithm', 'data structure', 'complexity', 'performance'
      ];
      
      const technicalTermCount = this.countKeywords(text, technicalTerms);
      const hasStructure = text.includes('.') && text.length > 50;
      const completenessIndicator = wordCount > 40 ? 1 : 0;
      
      // Base score for technical answers is higher
      confidenceScore = 6 + (technicalTermCount * 0.2) + (hasStructure ? 1 : 0) + (completenessIndicator ? 1 : 0);
      
      // Apply modifiers
      confidenceScore += confidenceCount * 0.3;
      confidenceScore -= uncertaintyCount * 0.2;
      confidenceScore -= (fillerCount / Math.max(1, wordCount)) * 8;
    } else {
      // For behavioral questions, use original calculation
      const textLengthFactor = Math.min(1, Math.max(0.3, wordCount / 100));
      confidenceScore = 5 * textLengthFactor * (0.7 + normalizedScore * 0.3);
      
      // Adjust based on confidence indicators
      confidenceScore += confidenceCount * 0.5;
      confidenceScore -= uncertaintyCount * 0.3;
      confidenceScore -= (fillerCount / Math.max(1, wordCount)) * 10;
    }
    
    // Add slight randomness to avoid identical scores (±0.3)
    confidenceScore += (Math.random() - 0.5) * 0.6;
    confidenceScore = Math.max(0, Math.min(10, confidenceScore));

    // Calculate clarity score based on structure and filler words
    let clarityScore;
    
    // If text appears to be nonsensical (few real words or very short)
    if (isNonsensical) {
      clarityScore = 1.0; // Very low clarity score for nonsensical text
    } else {
      // Dynamic baseline based on text structure
      const sentenceCount = text.split(/[.!?]+/).filter(s => s.trim().length > 0).length;
      const avgWordsPerSentence = wordCount / Math.max(1, sentenceCount);
      const sentenceStructureFactor = Math.min(1, Math.max(0.5, 20 / Math.max(1, avgWordsPerSentence))); // Optimal ~15-20 words per sentence
      
      clarityScore = 7 * sentenceStructureFactor; // Dynamic baseline
      
      // Apply penalties with safeguards against extreme values
      const fillerPenalty = Math.min(3, (fillerCount / Math.max(1, wordCount)) * 15); // Reduced cap filler penalty
      const uncertaintyPenalty = Math.min(2, uncertaintyCount * 0.2); // Reduced uncertainty penalty
      
      clarityScore -= fillerPenalty;
      clarityScore -= uncertaintyPenalty;
      
      // Add slight randomness to avoid identical scores (±0.3)
      clarityScore += (Math.random() - 0.5) * 0.6;
    }
    
    // Ensure score is within valid range
    clarityScore = Math.max(0, Math.min(10, clarityScore));

    // Determine emotional tone
    const positivity = Math.max(0, customScore / Math.max(1, Math.abs(customScore)));
    const negativity = Math.max(0, -customScore / Math.max(1, Math.abs(customScore)));
    const neutrality = 1 - Math.abs(customScore / Math.max(1, Math.abs(customScore)));

    return {
      sentiment: {
        overall: this.normalizeToRange(customScore, -10, 10, -1, 1),
        confidence: normalizedScore,
        positivity: positivity,
        negativity: negativity,
        neutrality: neutrality
      },
      communication: {
        clarity: parseFloat(clarityScore.toFixed(1)),
        fluency: this.calculateFluency(text, fillerCount),
        pace: this.determinePace(wordCount, text.length),
        fillerWords: fillerCount,
        wordCount: wordCount
      },
      confidence: {
        score: parseFloat(confidenceScore.toFixed(1)),
        indicators: this.getConfidenceIndicators(confidenceCount, uncertaintyCount, fillerCount),
        improvements: this.getImprovementSuggestions(confidenceScore, clarityScore, fillerCount)
      },
      keywords: this.extractKeywords(text),
      suggestedImprovements: this.generateImprovements(confidenceScore, clarityScore, fillerCount, wordCount)
    };
  }

  // Helper methods
  countKeywords(text, keywords) {
    const lowerText = text.toLowerCase();
    return keywords.reduce((count, keyword) => {
      const regex = new RegExp(`\\b${keyword}\\b`, 'gi');
      const matches = lowerText.match(regex);
      return count + (matches ? matches.length : 0);
    }, 0);
  }

  normalizeToRange(value, inMin, inMax, outMin, outMax) {
    return (value - inMin) * (outMax - outMin) / (inMax - inMin) + outMin;
  }

  calculateFluency(text, fillerWords) {
    const sentences = text.split(/[.!?]+/).filter(s => s.trim().length > 0);
    const avgWordsPerSentence = text.split(/\s+/).length / Math.max(1, sentences.length);
    
    let fluencyScore = 7; // baseline
    fluencyScore += Math.min(2, (avgWordsPerSentence - 10) / 5); // optimal 10-15 words per sentence
    fluencyScore -= (fillerWords / text.split(/\s+/).length) * 10;
    
    return Math.max(0, Math.min(10, parseFloat(fluencyScore.toFixed(1))));
  }

  determinePace(wordCount, textLength) {
    const avgWordLength = textLength / Math.max(1, wordCount);
    
    if (wordCount < 50 || avgWordLength > 6) return 'slow';
    if (wordCount > 150 || avgWordLength < 4) return 'fast';
    return 'normal';
  }

  getConfidenceIndicators(confidenceCount, uncertaintyCount, fillerCount) {
    const indicators = [];
    
    if (confidenceCount > 2) indicators.push('Uses confident language');
    if (uncertaintyCount > 3) indicators.push('Shows uncertainty in responses');
    if (fillerCount > 5) indicators.push('Frequent use of filler words');
    if (confidenceCount > uncertaintyCount) indicators.push('Generally confident tone');
    
    return indicators;
  }

  getImprovementSuggestions(confidenceScore, clarityScore, fillerCount) {
    const suggestions = [];
    
    if (confidenceScore < 6) {
      suggestions.push('Use more assertive language');
      suggestions.push('Practice expressing your accomplishments confidently');
    }
    
    if (clarityScore < 7) {
      suggestions.push('Structure your answers more clearly');
      suggestions.push('Use specific examples to support your points');
    }
    
    if (fillerCount > 3) {
      suggestions.push('Reduce filler words like "um" and "uh"');
      suggestions.push('Pause briefly instead of using filler words');
    }
    
    return suggestions;
  }

  extractKeywords(text) {
    const words = text.toLowerCase()
      .replace(/[^\w\s]/g, '')
      .split(/\s+/)
      .filter(word => word.length > 3 && !this.isStopWord(word));
    
    // Count word frequency
    const wordCount = {};
    words.forEach(word => {
      wordCount[word] = (wordCount[word] || 0) + 1;
    });
    
    // Return top 5 most frequent keywords
    return Object.entries(wordCount)
      .sort(([,a], [,b]) => b - a)
      .slice(0, 5)
      .map(([word]) => word);
  }

  isStopWord(word) {
    const stopWords = [
      'the', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of', 'with',
      'by', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has',
      'had', 'do', 'does', 'did', 'will', 'would', 'could', 'should', 'may',
      'might', 'can', 'this', 'that', 'these', 'those', 'i', 'you', 'he',
      'she', 'it', 'we', 'they', 'my', 'your', 'his', 'her', 'its', 'our', 'their'
    ];
    return stopWords.includes(word.toLowerCase());
  }

  generateImprovements(confidenceScore, clarityScore, fillerCount, wordCount) {
    const improvements = [];
    
    if (confidenceScore < 7) {
      improvements.push('Practice speaking with more conviction about your achievements');
      improvements.push('Use action words to describe your experiences');
    }
    
    if (clarityScore < 7) {
      improvements.push('Use the STAR method (Situation, Task, Action, Result) for storytelling');
      improvements.push('Practice organizing your thoughts before speaking');
    }
    
    if (fillerCount / wordCount > 0.05) {
      improvements.push('Record yourself practicing to identify filler word patterns');
      improvements.push('Take brief pauses to collect your thoughts instead of using fillers');
    }
    
    if (wordCount < 30) {
      improvements.push('Provide more detailed examples to support your answers');
      improvements.push('Elaborate on your experiences with specific details');
    }
    
    return improvements;
  }

  getDefaultAnalysis() {
    return {
      sentiment: {
        overall: 0,
        confidence: 0,
        positivity: 0,
        negativity: 0,
        neutrality: 0
      },
      communication: {
        clarity: 0,
        fluency: 0,
        pace: 'none',
        fillerWords: 0,
        wordCount: 0
      },
      confidence: {
        score: 0,
        indicators: [],
        improvements: ['Provide a response to get detailed feedback']
      },
      keywords: [],
      suggestedImprovements: ['Please provide a valid response with speech content to analyze']
    };
  }

  // Generate comprehensive feedback based on performance metrics
  generateComprehensiveFeedback(analysis) {
    const feedback = {
      strengths: [...(analysis.strengths || [])],
      improvements: [...(analysis.suggestedImprovements || [])],
      summary: '',
      scores: {
        confidence: analysis.confidence?.score || 0,
        clarity: analysis.communication?.clarity || 0,
        fluency: analysis.communication?.fluency || 0
      },
      performanceMetrics: {
        contentQuality: 0,
        deliveryEffectiveness: 0,
        overallImpression: 0
      }
    };

    // Calculate content quality based on confidence and clarity
    feedback.performanceMetrics.contentQuality =
      ((analysis.confidence?.score || 0) * 0.6) +
      ((analysis.communication?.clarity || 0) * 0.4);

    // Calculate delivery effectiveness
    const deliveryScore = analysis.communication?.fluency || 0;
    feedback.performanceMetrics.deliveryEffectiveness = parseFloat(deliveryScore.toFixed(1));

    // Calculate overall impression (weighted combination of content and delivery)
    feedback.performanceMetrics.overallImpression = parseFloat(
      ((feedback.performanceMetrics.contentQuality * 0.6) +
       (feedback.performanceMetrics.deliveryEffectiveness * 0.4)).toFixed(1)
    );

    const overallScore = feedback.performanceMetrics.overallImpression;

    if (overallScore >= 8.5) {
      feedback.summary = 'Outstanding performance with exceptional communication skills. Your responses were well-structured and highly effective.';
    } else if (overallScore >= 7.5) {
      feedback.summary = 'Strong performance with effective communication skills. Your content was clear and engaging, with only minor areas for improvement.';
    } else if (overallScore >= 6.5) {
      feedback.summary = 'Good performance with solid communication fundamentals. With focused practice on specific areas, you can further enhance your effectiveness.';
    } else if (overallScore >= 5.5) {
      feedback.summary = 'Satisfactory performance with several areas for development. Focus on improving content structure and clarity.';
    } else {
      feedback.summary = 'Your performance shows potential but needs improvement in content organization and clarity. Focused practice will help you develop these skills.';
    }

    return feedback;
  }
}

module.exports = new SentimentAnalyzer();